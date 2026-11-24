"""Train DRON's small educational CNN–LSTM and save the browser weights.

Requires NumPy. Run from any directory with python3 scripts/train-stress-model.py.
All input data is generated from seeded scenarios; it is not agronomic field data.
"""

import json
from pathlib import Path

import numpy as np


def samples(count, seed):
    rng = np.random.default_rng(seed)
    kinds = np.tile(np.arange(3), count // 3)
    rng.shuffle(kinds)
    shape = (count, 1)
    time = np.arange(5)[None, :]
    # Healthy vegetation, stressed vegetation, and sparse cover with low NDVI.
    vi_level = np.array([0.62, 0.49, 0.29])[kinds, None]
    vi_slope = np.array([-0.003, -0.045, -0.008])[kinds, None]
    texture_level = np.array([0.26, 0.44, 0.34])[kinds, None]
    texture_slope = np.array([0.003, 0.055, 0.008])[kinds, None]
    ndvi = vi_level + rng.normal(0, 0.09, shape) + (vi_slope + rng.normal(0, 0.018, shape)) * time
    texture = texture_level + rng.normal(0, 0.10, shape) + (texture_slope + rng.normal(0, 0.018, shape)) * time
    ndvi += rng.normal(0, 0.035, ndvi.shape)
    texture += rng.normal(0, 0.055, texture.shape)
    features = np.stack((np.clip(ndvi, -1, 1), np.clip(texture, 0, 1)), axis=-1)
    return features, (kinds == 1).astype(float)


def sigmoid(values):
    return 1 / (1 + np.exp(-np.clip(values, -40, 40)))


def forward(features, params):
    conv, conv_bias, kernel, recurrent, bias, head, intercept = params
    # The transformation is fixed and identical in the browser implementation.
    features = (features - 0.4) * 3
    pairs = [np.concatenate((features[:, t, :], features[:, t + 1, :]), axis=1) for t in range(4)]
    units = len(head)
    hidden = np.zeros((len(features), units))
    cell = np.zeros_like(hidden)
    cache = []
    for pair in pairs:
        encoded = np.tanh(pair @ conv + conv_bias)
        gates = encoded @ kernel + hidden @ recurrent + bias
        input_gate, forget_gate, output_gate = np.split(sigmoid(gates[:, :3 * units]), 3, axis=1)
        candidate = np.tanh(gates[:, 3 * units:])
        next_cell = forget_gate * cell + input_gate * candidate
        active = np.tanh(next_cell)
        cache.append((pair, encoded, hidden, cell, input_gate, forget_gate, output_gate, candidate, active))
        hidden = output_gate * active
        cell = next_cell
    return sigmoid(hidden @ head + intercept[0]), hidden, cache


def loss(probability, labels):
    p = np.clip(probability, 1e-9, 1 - 1e-9)
    return float(-np.mean(labels * np.log(p) + (1 - labels) * np.log(1 - p)))


def gradients(probability, labels, hidden, cache, params):
    conv, _, kernel, recurrent, _, head, _ = params
    dcw, dcb, dkw, drw, db, dhw, dhi = [np.zeros_like(param) for param in params]
    output_error = (probability - labels) / len(labels)
    dhw[:] = hidden.T @ output_error
    dhi[0] = output_error.sum()
    hidden_error = output_error[:, None] * head
    cell_error = np.zeros_like(hidden_error)

    for pair, encoded, previous_hidden, previous_cell, i, f, o, g, active in reversed(cache):
        cell_error += hidden_error * o * (1 - active**2)
        gate_error = np.concatenate((
            cell_error * g * i * (1 - i),
            cell_error * previous_cell * f * (1 - f),
            hidden_error * active * o * (1 - o),
            cell_error * i * (1 - g**2),
        ), axis=1)
        encoded_error = (gate_error @ kernel.T) * (1 - encoded**2)
        dcw += pair.T @ encoded_error
        dcb += encoded_error.sum(axis=0)
        dkw += encoded.T @ gate_error
        drw += previous_hidden.T @ gate_error
        db += gate_error.sum(axis=0)
        hidden_error = gate_error @ recurrent.T
        cell_error = cell_error * f
    return dcw, dcb, dkw, drw, db, dhw, dhi


def train():
    train_x, train_y = samples(216, seed=2403)
    test_x, test_y = samples(72, seed=3105)
    rng = np.random.default_rng(332)
    units, filters, epochs = 6, 5, 130
    params = [
        rng.normal(0, .35, (4, filters)), np.zeros(filters),
        rng.normal(0, .32, (filters, 4 * units)), rng.normal(0, .26, (units, 4 * units)),
        np.concatenate((np.zeros(units), np.ones(units), np.zeros(2 * units))),
        rng.normal(0, .3, units), np.zeros(1),
    ]
    initial_loss = loss(forward(train_x, params)[0], train_y)
    first = [np.zeros_like(param) for param in params]
    second = [np.zeros_like(param) for param in params]
    for epoch in range(1, epochs + 1):
        p, hidden, cache = forward(train_x, params)
        grad = gradients(p, train_y, hidden, cache, params)
        for i, (param, value) in enumerate(zip(params, grad)):
            first[i] = 0.9 * first[i] + 0.1 * value
            second[i] = 0.999 * second[i] + 0.001 * value**2
            adjusted = first[i] / (1 - 0.9**epoch)
            scale = np.sqrt(second[i] / (1 - 0.999**epoch)) + 1e-8
            param -= .016 * adjusted / scale

    threshold = .60
    test_p = forward(test_x, params)[0]
    p = test_p >= threshold
    positive = test_y == 1
    tp = int(np.sum(p & positive))
    fp = int(np.sum(p & ~positive))
    tn = int(np.sum(~p & ~positive))
    fn = int(np.sum(~p & positive))
    metrics = {
        'trainCount': len(train_y), 'testCount': len(test_y), 'epochs': epochs,
        'initialLoss': initial_loss, 'trainLoss': loss(forward(train_x, params)[0], train_y),
        'testLoss': loss(test_p, test_y), 'threshold': threshold,
        'accuracy': (tp + tn) / len(test_y), 'recall': tp / (tp + fn),
        'tp': tp, 'fp': fp, 'tn': tn, 'fn': fn,
    }
    oracle = {'input': test_x[0].tolist(), 'probability': float(test_p[0])}
    names = ('conv', 'convBias', 'kernel', 'recurrent', 'bias', 'head', 'intercept')
    weights = {key: np.round(param, 9).tolist() for key, param in zip(names, params)}
    data = {'weights': weights, 'metrics': metrics, 'oracle': oracle}
    output = Path(__file__).resolve().parents[1] / 'dist' / 'assets' / 'stress-weights.js'
    output.write_text(
        '// Educational weights from scripts/train-stress-model.py. Synthetic data.\n'
        'const StressWeights = ' + json.dumps(data, indent=2) + ';\n',
        encoding='utf-8',
    )
    print(json.dumps(metrics, indent=2))


if __name__ == '__main__':
    train()
