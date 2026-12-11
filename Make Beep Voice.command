#!/bin/bash
cd "$(dirname "$0")"
python3 make_beep_voice.py
echo
read -n 1 -s -r -p "Press any key to close"
