"""Run external offline recognition and alignment on a supplied WAV and exact transcript."""
import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

from phoneme_align import aligned


def check(data):
    cues = data['phonemes']
    assert len(cues) >= 2
    previous = 0
    for cue in cues:
        assert previous <= cue['start'] < cue['end'] <= data['duration']
        assert cue['value']
        previous = cue['end']
    assert any(c['value'] != 'SIL' for c in cues)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('wav', type=Path)
    parser.add_argument('text')
    args = parser.parse_args()
    forced, auto = aligned(args.wav, args.text), aligned(args.wav)
    check(forced)
    check(auto)
    try:
        aligned(args.wav, 'jkqxqvvksssss')
        raise AssertionError('Accepted word missing from dictionary')
    except ValueError as error:
        assert 'dictionary' in str(error)
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp, 'out.json')
        path.write_text('existing')
        process = subprocess.run([sys.executable, str(Path(__file__).with_name('phoneme_align.py')),
                                  str(args.wav), '--out', str(path)], capture_output=True)
        assert process.returncode and b'Output exists' in process.stderr and path.read_text() == 'existing'
    print(json.dumps({'forced': len(forced['phonemes']), 'recognize': len(auto['phonemes']),
                      'same_transcript': auto['words'] == forced['words'], 'duration': forced['duration']}))
