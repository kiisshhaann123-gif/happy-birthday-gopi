#!/usr/bin/env python3
"""Make Beep (FUN LINGO's robot pet) say "Otanjōbi omedetō!" in his own ElevenLabs voice.

Uses the same voice, model and settings as FUN LINGO (toddler-lang-app/tools/audio),
and the API key that is already saved there. Writes beep_omedeto.mp3 next to this file.
Run:  python3 make_beep_voice.py   (or double-click "Make Beep Voice.command")
"""
import os, sys, json

HERE = os.path.dirname(os.path.abspath(__file__))
FUN_LINGO_AUDIO = os.path.expanduser('~/Website/toddler-lang-app/tools/audio')
sys.path.insert(0, FUN_LINGO_AUDIO)
import generate_audio as ga  # FUN LINGO's own ElevenLabs helper

TEXT = 'おたんじょうび、おめでとう！'   # Otanjōbi omedetō!
OUT = os.path.join(HERE, 'beep_omedeto.mp3')

cfg = ga.voices_cfg()
voice = cfg['pets']['beep']
audio, model = ga.speak(ga.api_key(), TEXT, voice, 'ja', cfg)
with open(OUT, 'wb') as f:
    f.write(audio)
print(f'Saved {OUT} ({len(audio) // 1024} KB, {model}). Tell Claude it is ready.')
