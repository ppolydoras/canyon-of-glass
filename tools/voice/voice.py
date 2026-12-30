#!/usr/bin/env python3
"""Speaks every line of the game (see lines.js) and writes voice/<key>.mp3. Only lines without a file are made.

usage: python tools/voice/voice.py [--all] [--only TEXT]
It needs kokoro-onnx, numpy, scipy and ffmpeg, and the Kokoro model (Apache 2.0) in ~/.cache/kokoro-tts:
kokoro-v1.0.onnx and voices-v1.0.bin. Everything runs on this computer; no text is sent anywhere.
"""
import glob, json, os, re, subprocess, sys, tempfile
import numpy as np
from scipy.signal import butter, sosfilt, resample_poly, fftconvolve
from scipy.io import wavfile
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, '../../voice'); M = os.path.expanduser('~/.cache/kokoro-tts/')
sys.path += glob.glob(M + 'venv/lib/python3*/site-packages')   # where kokoro-onnx was installed
from kokoro_onnx import Kokoro
from kokoro_onnx.tokenizer import Tokenizer
VOICE = {'Ines': ('af_heart', 'en-us', 1.0), 'Rosa': ('bf_isabella', 'en-gb', .95), 'Ines 2': ('af_heart', 'en-us', .92), 'Story': ('bm_george', 'en-gb', .84), 'Halden': ('af_sarah', 'en-us', .84),
         'Marco': ('am_michael', 'en-us', 1.04), 'Jun': ('am_puck', 'en-us', .94), 'Ada': ('bf_emma', 'en-gb', 1.0), 'Leo': ('am_fenrir', 'en-us', 1.06)}
SHOUT, SLOW = {'ahead', 'behind', 'clock', 'last'}, {'film'}   # said faster; said slowly, sentence by sentence
rng = np.random.default_rng(5)
def f(x, sr, kind, hz, o=2): return sosfilt(butter(o, hz, kind, fs=sr, output='sos'), x)
def trim(x, sr):
    e = np.convolve(np.abs(x), np.ones(240) / 240, 'same'); on = np.where(e > .012 * max(1e-6, e.max() / .12))[0]
    return x[max(0, on[0] - int(.03 * sr)):on[-1] + int(.12 * sr)] if len(on) else x
def rms(x): w = 2400; r = np.array([np.sqrt((x[i:i + w] ** 2).mean()) for i in range(0, max(1, len(x) - w), w)]); return np.sqrt((np.sort(r)[len(r) // 3:] ** 2).mean()) + 1e-9
def level(x, to): x = np.tanh(x * to / rms(x) * 1.1) / 1.1; return x * min(1, .92 / np.abs(x).max())
def radio(x, sr):   # a small loudspeaker in a cockpit: no lows, no highs, a little too loud, a click at both ends
    y = f(f(x, sr, 'high', 330), sr, 'low', 3500, 3); y = np.tanh(y / rms(y) * .55) * .8 + f(x / rms(x), sr, 'high', 200) * .12
    n = len(y); s = f(rng.normal(size=n), sr, 'band', [900, 3000]) * .018; a, b = int(.07 * sr), int(.09 * sr); y = np.concatenate([np.zeros(a), y, np.zeros(b)]); z = f(rng.normal(size=len(y)), sr, 'band', [900, 3200]) * .02
    k = np.exp(-np.arange(int(.03 * sr)) / sr / .006) * f(rng.normal(size=int(.03 * sr)), sr, 'high', 1200) * .35; z[:len(k)] += k; z[-len(k):] += k * .8; return y + z
def hall(x, sr):   # the storyteller stands on a dark stage
    y = resample_poly(x, 1091, 1000)   # one and a half semitones deeper
    y = y + f(y, sr, 'low', 190) * .5; n = int(3.2 * sr); t = np.arange(n) / sr; h = f(rng.normal(size=n), sr, 'low', 2600) * np.exp(-t * 2.6); h[:int(.045 * sr)] = 0; h /= np.sqrt((h * h).sum())
    y = np.concatenate([y / rms(y), np.zeros(int(1.6 * sr))]); return y + fftconvolve(y, h)[:len(y)] * .34 * np.minimum(1, (len(y) - np.arange(len(y))) / (.6 * sr))
def robot(x, sr): t = np.arange(len(x)) / sr; return x * (.45 + .55 * np.sign(np.sin(2 * np.pi * 62 * t))) + np.roll(x, int(.011 * sr)) * .5
def street(x, sr):   # a loudspeaker high over the city: the words come back from every wall
    y = f(f(x, sr, 'high', 260), sr, 'low', 3600, 2); y = np.concatenate([np.tanh(y / rms(y) * .5), np.zeros(int(2.4 * sr))]); o = y.copy()
    for d, g, c in ((.23, .34, 2600), (.41, .26, 2100), (.67, .20, 1700), (1.02, .13, 1300), (1.44, .08, 1000)): z = np.roll(y, int(d * sr)); z[:int(d * sr)] = 0; o += f(z, sr, 'low', c) * g
    n = int(3.5 * sr); t = np.arange(n) / sr; h = f(rng.normal(size=n), sr, 'low', 1900) * np.exp(-t * 1.9); h /= np.sqrt((h * h).sum()); return (o + fftconvolve(o, h)[:len(o)] * .42) * np.minimum(1, (len(o) - np.arange(len(o))) / (.8 * sr))
def words(t): return t.replace('’', "'").replace('“', '').replace('”', '').replace(' ', ' ').replace('…', '...').replace('Jun ', 'Joon ').replace('Jun,', 'Joon,')
def main():
    lines = [json.loads(l) for l in subprocess.run(['node', os.path.join(HERE, 'lines.js')], capture_output=True, text=True, check=True).stdout.splitlines()]
    k = tok = None; os.makedirs(OUT, exist_ok=True); only = sys.argv[sys.argv.index('--only') + 1] if '--only' in sys.argv else ''
    for l in lines:
        p = os.path.join(OUT, l['key'] + '.mp3')
        if only and only not in l['who'] + '|' + l['text'] or not only and '--all' not in sys.argv and os.path.exists(p): continue
        if not k: k = Kokoro(M + 'kokoro-v1.0.onnx', M + 'voices-v1.0.bin'); tok = Tokenizer()
        v, lang, sp = VOICE[l['who']]; x, at = np.zeros(0), []
        # the storyteller takes his time: a silence after every sentence, and a longer one where the text has dots
        for q in re.findall(r'[^.!?…]+[.!?…]*', l['text']) if l['who'] in ('Story', 'Halden') or l['kind'] in SLOW else [l['text']]:
            ph = tok.phonemize(words(q.strip()), lang).replace('hˈældən', 'hˈɔːldən')
            y, sr = k.create(ph, voice=v, speed=sp * (1.12 if l['kind'] in SHOUT else .9 if l['kind'] in SLOW else 1), lang=lang, is_phonemes=True); at.append(round(len(x) / sr * (1.091 if l['who'] == 'Story' else 1), 2)); x = np.concatenate([x, trim(np.asarray(y, float), sr), np.zeros(int((1.0 if '…' in q else .5) * sr) if l['who'] in ('Story', 'Halden') else int(.7 * sr) if l['kind'] in SLOW else 0)])
        y = level(hall(x, sr) if l['who'] == 'Story' else street(x, sr) if l['who'] == 'Halden' else radio(robot(x, sr) if l['who'] == 'Ines 2' else x, sr), .2)
        w = tempfile.mktemp('.wav'); wavfile.write(w, sr, (y * 32767).astype(np.int16)); subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', w, '-map_metadata', '-1', '-ac', '1', '-b:a', '64k' if l['who'] in ('Story', 'Halden') else '40k', p], check=True); os.remove(w)
        print(l['key'], l['who'], l['kind'], round(len(y) / sr, 2), l['text'], at if len(at) > 1 else '', flush=True)
main()
