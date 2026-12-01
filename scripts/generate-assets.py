#!/usr/bin/env python3
"""Generate original deterministic PCM assets; no recordings or external media."""
import math
from pathlib import Path
import struct
import wave
root = Path(__file__).resolve().parents[1]
def wav(path, rate, count, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), 'wb') as out:
        out.setparams((1, 2, rate, count, 'NONE', 'not compressed'))
        out.writeframes(b''.join(struct.pack('<h', int(value(i))) for i in range(count)))
wav(root / 'audio/silence.wav', 8000, 8000, lambda i: 0)
rate, count = 24000, 4800
wav(root / 'public/poslech-pripraven.wav', rate, count,
    lambda i: 3500 * math.sin(2*math.pi*660*i/rate) * math.sin(math.pi*i/count)**2)
