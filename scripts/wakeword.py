"""Optional local-only wake word adapter. No cloud requests, no recordings.

Requires a pre-downloaded openWakeWord ONNX model plus its local feature models.
Install and validate on the target audio hardware; see README.
"""
import argparse
import json
import os
import time

def emit(kind, **data):
    print(json.dumps({"type": kind, **data}), flush=True)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    args = parser.parse_args()
    if not os.path.isfile(args.model):
        raise RuntimeError("Model file not found")
    import numpy as np
    import sounddevice as sd
    from openwakeword.model import Model
    model = Model(wakeword_models=[args.model], inference_framework="onnx")
    label = os.path.basename(args.model)
    last_wake = 0
    with sd.InputStream(samplerate=16000, blocksize=1280, channels=1, dtype="int16") as stream:
        emit("ready", model=label)
        while True:
            audio, overflow = stream.read(1280)
            if overflow:
                model.reset()
                continue
            predictions = model.predict(np.asarray(audio).reshape(-1))
            score = max(float(v) for v in predictions.values())
            if score >= 0.65 and time.monotonic() - last_wake > 6:
                last_wake = time.monotonic()
                emit("wake", model=label, score=score)
                model.reset()

if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except Exception as error:
        emit("error", message=str(error))
        raise SystemExit(1)
