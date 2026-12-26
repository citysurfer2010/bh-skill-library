"""Turns server/lib/topic-classes.json into server/lib/topic-vectors.json with the CLIP text model. Run on a build machine, never on the server.

Model: Xenova/clip-vit-base-patch32 (ONNX export of openai/clip-vit-base-patch32, MIT), revision 6b7c523703ae26e39be4b03774966f8571c7f523,
onnx/text_model.onnx sha256 3f6571f5bad13a97c469c1622e1cfc4d9aef78b79fdbfcff804ca357bfada8cc.
Usage: python topic-vectors.py <folder with text_model.onnx and tokenizer.json>   (needs onnxruntime, numpy, tokenizers)
"""
import base64
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

LIB = Path(__file__).resolve().parent.parent / "server" / "lib"
END = 49407

source = (LIB / "topic-classes.json").read_bytes()
model = Path(sys.argv[1])
tokenizer = Tokenizer.from_file(str(model / "tokenizer.json"))
session = ort.InferenceSession(str(model / "text_model.onnx"), providers=["CPUExecutionProvider"])


def embed(text):
    ids = tokenizer.encode(text).ids[:77]
    ids += [END] * (77 - len(ids))
    out = session.run(["text_embeds"], {"input_ids": np.array([ids], np.int64)})[0][0]
    return out / np.linalg.norm(out)


classes = []
for group, entries in json.loads(source).items():
    for name, prompts in entries.items():
        mean = np.mean([embed(p) for p in prompts], axis=0)
        mean /= np.linalg.norm(mean)
        classes.append({"group": group, "name": name, "vec": base64.b64encode(np.round(mean * 32767).astype("<i2").tobytes()).decode()})
(LIB / "topic-vectors.json").write_text(json.dumps({"source": hashlib.sha256(source).hexdigest()[:16], "classes": classes}, separators=(",", ":")) + "\n")
print(len(classes), "classes")
