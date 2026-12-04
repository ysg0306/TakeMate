"""Export furence-ai Korean SER to ONNX and quantize MatMul weights for WASM.

Model revision: d5e68f251a8c14c56d90c4f60b7c017b855b3cc3 (Apache-2.0).
Architecture/normalization follow furence-ai/Korean-SER-Benchmark's engine,
heads.OfficialFrameMLP and backbones._hf (MIT). No remote code is executed.
Usage: python export_korean_voice.py CHECKPOINT XLSR_CONFIG SCRATCH OUTPUT_DIR
"""
import gc
import hashlib
import json
import sys
import time
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import torch
from onnx.external_data_helper import set_external_data
from onnxruntime.quantization import QuantType, quantize_dynamic
from torch import nn
from transformers import Wav2Vec2Config, Wav2Vec2Model


class KoreanSER(nn.Module):
    def __init__(self, config):
        super().__init__()
        config._attn_implementation = "eager"
        self.backbone = Wav2Vec2Model(config)
        self.pre = nn.Linear(1024, 256)
        self.post = nn.Linear(256, 4)

    def forward(self, waveform):
        centered = waveform - waveform.mean(1, keepdim=True)
        normalized = centered / torch.sqrt(centered.square().mean(1, keepdim=True) + 1e-5)
        frames = self.backbone(normalized).last_hidden_state
        return self.post(self.pre(frames).relu().mean(1))


def shard(model_path, folder, limit=85_000_000):
    model = onnx.load(str(model_path))
    folder.mkdir(parents=True, exist_ok=True)
    index, offset, handle = -1, 0, None
    for tensor in model.graph.initializer:
        if len(tensor.raw_data) < 1024:
            continue
        raw = tensor.raw_data
        if handle is None or offset + len(raw) > limit:
            if handle:
                handle.close()
            index += 1
            name = f"weights-{index}.bin"
            handle = (folder / name).open("wb")
            offset = 0
        set_external_data(tensor, location=name, offset=offset, length=len(raw))
        handle.write(raw)
        tensor.ClearField("raw_data")
        offset += len(raw)
    if handle:
        handle.close()
    onnx.save(model, str(folder / "model.onnx"))
    files = []
    for file in sorted(folder.glob("*")):
        if file.suffix not in [".bin", ".onnx"]:
            continue
        files.append({"name": file.name, "bytes": file.stat().st_size,
                      "sha256": hashlib.sha256(file.read_bytes()).hexdigest()})
    return files


if __name__ == "__main__":
    checkpoint, config_file, scratch, destination = map(Path, sys.argv[1:])
    scratch.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(4)
    state = torch.load(checkpoint, map_location="cpu", weights_only=True)
    assert state["label_to_english"] == {0: "happy", 1: "sad", 2: "angry", 3: "neutral"}
    model = KoreanSER(Wav2Vec2Config.from_json_file(str(config_file))).eval()
    model.backbone.load_state_dict({k.removeprefix("adapter.model."): v for k, v in state["model_state"].items() if k.startswith("adapter.model.")}, strict=True)
    model.pre.load_state_dict({k.removeprefix("head.pre_net."): v for k, v in state["model_state"].items() if k.startswith("head.pre_net.")})
    model.post.load_state_dict({k.removeprefix("head.post_net."): v for k, v in state["model_state"].items() if k.startswith("head.post_net.")})
    del state
    gc.collect()
    rng = np.random.default_rng(8)
    signals = [rng.normal(0, .07, (1, n)).astype("float32") for n in [16000, 48000, 80000]]
    with torch.inference_mode():
        expected = [torch.softmax(model(torch.from_numpy(x)), -1).numpy() for x in signals]
    print("Loaded checkpoint and evaluated original", flush=True)
    fp32, int8 = scratch / "korean-fp32.onnx", scratch / "korean-int8.onnx"
    torch.onnx.export(model, (torch.from_numpy(signals[1]),), str(fp32),
                      input_names=["waveform"], output_names=["logits"],
                      dynamic_axes={"waveform": {1: "samples"}}, opset_version=17, dynamo=False)
    del model
    gc.collect()
    print("Exported ONNX", flush=True)
    quantize_dynamic(str(fp32), str(int8), weight_type=QuantType.QInt8,
                     op_types_to_quantize=["MatMul"], per_channel=True)
    print("Quantized MatMul weights", flush=True)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    validation = []
    for path in [fp32, int8]:
        session = ort.InferenceSession(str(path), sess_options=options, providers=["CPUExecutionProvider"])
        rows = []
        for x, original in zip(signals, expected):
            start = time.perf_counter()
            result = session.run(None, {"waveform": x})[0]
            elapsed = time.perf_counter() - start
            exp = np.exp(result - result.max(-1, keepdims=True))
            probabilities = exp / exp.sum(-1, keepdims=True)
            rows.append({"samples": x.shape[1], "seconds": elapsed,
                         "max_probability_error": float(np.abs(probabilities - original).max()),
                         "same_top_class": bool(probabilities.argmax() == original.argmax())})
        validation.append({"model": path.name, "results": rows})
        del session
        gc.collect()
    files = shard(int8, destination)
    manifest = {"model": "furence-ai/korean-ser-wav2vec2-xlsr-4class",
                "revision": "d5e68f251a8c14c56d90c4f60b7c017b855b3cc3",
                "labels": ["happy", "sad", "angry", "neutral"],
                "quantization": "dynamic per-channel int8 MatMul weights; convolutions FP32",
                "files": files, "conversionChecks": validation}
    (destination / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf8")
    print(json.dumps(manifest), flush=True)
