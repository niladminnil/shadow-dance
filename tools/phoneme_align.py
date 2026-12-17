"""Offline US English alignment. Optional PocketSphinx is never installed here."""

import argparse
import json
import re
import wave
from contextlib import chdir
from importlib.metadata import version
from pathlib import Path


def aligned(audio, text=None):
    with wave.open(str(audio), 'rb') as reader:
        frames = reader.getnframes()
        if (reader.getframerate(), reader.getsampwidth(), reader.getnchannels()) != (16000, 2, 1):
            raise ValueError('Expected a 16 kHz, mono, PCM16 WAV')
        if not 0 < frames <= 16000 * 60:
            raise ValueError('Select up to 60 seconds of speech')
        samples = reader.readframes(frames)
    if len(samples) != frames * 2 or not any(samples):
        raise ValueError('Incomplete or empty sound')
    from pocketsphinx import Decoder, get_model_path
    # The Windows native library opens model filenames through a narrow API.
    # Pass ASCII path components even when the venv is under a Unicode user name.
    with chdir(Path(get_model_path()) / 'en-us'):
        decoder = Decoder(samprate=16000, frate=100, loglevel='ERROR', hmm='en-us',
                          dict='cmudict-en-us.dict', lm='en-us.lm.bin' if text is None else None)
    if text is not None:
        normalized = text.lower().replace('’', "'")
        if re.search(r"[^a-z\s'.,:;!?\-\"]", normalized):
            raise ValueError('Use US English words and spell out numbers')
        words = re.findall(r"[a-z]+(?:'[a-z]+)*", normalized)
        if not 1 <= len(words) <= 400:
            raise ValueError('Expected 1–400 English words')
        missing = sorted(set(word for word in words if not decoder.lookup_word(word)))
        if missing:
            raise ValueError('Not in pronunciation dictionary: ' + ', '.join(missing[:8]))
        decoder.set_align_text(' '.join(words))

    def listen():
        decoder.start_utt()
        decoder.process_raw(samples, full_utt=True)
        decoder.end_utt()
    listen()
    if not decoder.hyp() or not decoder.hyp().hypstr.strip():
        raise ValueError('No speech aligned')
    heard = decoder.hyp().hypstr
    if text is not None and heard.split() != words:
        raise ValueError('Only a partial alignment was possible')
    decoder.set_alignment()
    listen()
    phonemes = []
    duration = frames / 16000
    for word in decoder.get_alignment():
        for phone in word:
            start = phone.start / 100
            end = min((phone.start + phone.duration) / 100, duration)
            if end > start:
                phonemes.append(dict(start=start, end=end, value=phone.name))
    if not phonemes or not any(p['value'] != 'SIL' for p in phonemes):
        raise ValueError('No phoneme intervals')
    return dict(format='arpabet', duration=duration, phonemes=phonemes, words=heard,
                engine='PocketSphinx ' + version('pocketsphinx'),
                mode='forced' if text is not None else 'recognize')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('audio', type=Path)
    transcript = parser.add_mutually_exclusive_group()
    transcript.add_argument('--text', help='Exact English transcript. If omitted, recognize automatically.')
    transcript.add_argument('--transcript', type=Path, help='UTF-8 transcript file.')
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.out.exists():
            raise FileExistsError('Output exists. Choose a new filename.')
        text = args.transcript.read_text(encoding='utf-8-sig') if args.transcript else args.text
        data = aligned(args.audio, text)
        with args.out.open('x', encoding='utf-8') as out:
            json.dump(data, out, ensure_ascii=False, indent=2)
        print(json.dumps(dict(engine=data['engine'], mode=data['mode'],
                              seconds=data['duration'], phonemes=len(data['phonemes']))))
    except (ImportError, OSError, RuntimeError, ValueError, wave.Error, EOFError) as exc:
        parser.error(str(exc))


if __name__ == '__main__':
    main()
