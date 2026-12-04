"""Export the pinned audEERING Wav2Small2.0 checkpoint for browser inference.

Architecture follows the author's model card (CC BY-NC-SA 4.0):
https://huggingface.co/audeering/wav2small/tree/6ea3fe5be073ba13083bb60d14af2736dc258de9
Install torch, safetensors, numpy, onnx and onnxruntime in an isolated environment.
Usage: python scripts/export_voice_model.py CHECKPOINT OUTPUT
The checkpoint includes the author's DFT and mel filters, so no regenerated filters
or extra audio preprocessing packages are needed.
"""
import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
import torch
from safetensors.torch import load_file
from torch import nn


class Conv(nn.Module):
    def __init__(self, incoming):
        super().__init__()
        self.conv = nn.Conv2d(incoming, 13, 3, padding=1, bias=False)
        self.norm = nn.BatchNorm2d(13)

    def forward(self, x):
        return self.norm(self.conv(x)).relu()


class Spectrogram(nn.Module):
    def __init__(self):
        super().__init__()
        self.conv_real = nn.Conv1d(1, 33, 64, stride=32, bias=False)
        self.conv_imag = nn.Conv1d(1, 33, 64, stride=32, bias=False)

    def forward(self, x):
        x = x[:, None, :]
        return self.conv_real(x).square() + self.conv_imag(x).square()


class Logmel(nn.Module):
    def __init__(self):
        super().__init__()
        self.register_buffer("melW", torch.empty(33, 26))
        self.register_buffer("amin", torch.empty(1))

    def forward(self, x):
        x = torch.matmul(x[:, None, :, :].transpose(2, 3), self.melW)
        return 10 * torch.log10(torch.maximum(x, self.amin))


class Vgg7(nn.Module):
    def __init__(self):
        super().__init__()
        for i in range(1, 8):
            setattr(self, f"l{i}", Conv(1 if i == 1 else 13))
        self.maxpool_A = nn.MaxPool2d(3, stride=2, padding=1)
        self.lin = nn.Conv2d(13, 13, 1)
        self.sof = nn.Conv2d(13, 13, 1)
        self.spectrogram_extractor = Spectrogram()
        self.logmel_extractor = Logmel()

    def forward(self, x):
        x = x - x.mean(1, keepdim=True)
        x = x / torch.sqrt(x.square().mean(1, keepdim=True) + 1e-7)
        x = self.logmel_extractor(self.spectrogram_extractor(x))
        for i in range(1, 8):
            x = getattr(self, f"l{i}")(x)
            if i == 3:
                x = self.maxpool_A(x)
        x = (self.lin(x) * self.sof(x).softmax(2)).sum(2)
        return torch.cat([x, torch.bmm(x, x.transpose(1, 2))], 2).reshape(-1, 338)


class Wav2Small(nn.Module):
    def __init__(self):
        super().__init__()
        self.vgg7 = Vgg7()
        self.adv = nn.Linear(338, 3)

    def forward(self, waveform):
        return self.adv(self.vgg7(waveform))


if __name__ == "__main__":
    model = Wav2Small().eval()
    model.load_state_dict(load_file(sys.argv[1]), strict=True)
    output = Path(sys.argv[2])
    torch.onnx.export(model, (torch.zeros(1, 48000),), str(output),
                      input_names=["waveform"], output_names=["adv"],
                      dynamic_axes={"waveform": {1: "samples"}},
                      opset_version=17, dynamo=False)
    session = ort.InferenceSession(str(output), providers=["CPUExecutionProvider"])
    rng = np.random.default_rng(7)
    errors = []
    for size in [16000, 32000, 48000, 80000]:
        waveform = rng.normal(0, .05, (1, size)).astype("float32")
        with torch.no_grad():
            expected = model(torch.from_numpy(waveform)).numpy()
        actual = session.run(None, {"waveform": waveform})[0]
        errors.append(float(np.abs(expected - actual).max()))
    assert max(errors) < 1e-4, errors
    print(json.dumps({"bytes": output.stat().st_size,
                      "max_absolute_errors": errors, "order": ["arousal", "dominance", "valence"]}))
