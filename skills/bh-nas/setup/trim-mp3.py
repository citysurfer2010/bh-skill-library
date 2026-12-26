#!/usr/bin/env python3
"""Cuts an MP3 at a frame border: trim-mp3.py SOURCE TARGET SECONDS. No ffmpeg on the host."""
import sys

BITRATES = {True: (0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320),  # MPEG 1 layer III
            False: (0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160)}  # MPEG 2 and 2.5
RATES = {3: (44100, 48000, 32000), 2: (22050, 24000, 16000), 0: (11025, 12000, 8000)}


def frame(data, at):
    """(length in bytes, length in seconds) of the layer III frame at `at`, or None."""
    if at + 4 > len(data) or data[at] != 0xFF or data[at + 1] & 0xE0 != 0xE0:
        return None
    version, layer = (data[at + 1] >> 3) & 3, (data[at + 1] >> 1) & 3
    bitrate, rate, padding = data[at + 2] >> 4, (data[at + 2] >> 2) & 3, (data[at + 2] >> 1) & 1
    if version == 1 or layer != 1 or bitrate in (0, 15) or rate == 3:
        return None
    first = version == 3
    hertz, samples = RATES[version][rate], 1152 if first else 576
    return samples // 8 * BITRATES[first][bitrate] * 1000 // hertz + padding, samples / hertz


def trim(data, seconds):
    at = 0
    if data[:3] == b"ID3" and len(data) > 10:
        at = 10 + (data[6] << 21 | data[7] << 14 | data[8] << 7 | data[9])
    out, played, first = [data[:at]], 0.0, True
    while at < len(data):
        found = frame(data, at)
        if not found:
            at += 1
            continue
        length, duration = found
        piece = data[at:at + length]
        at += length
        # The information frame states the old length: left out.
        if first and (b"Xing" in piece or b"Info" in piece):
            first = False
            continue
        first = False
        if len(piece) < length or played + duration > seconds:
            break
        played += duration
        out.append(piece)
    if not played:
        raise SystemExit("not an MP3")
    return b"".join(out)


if __name__ == "__main__":
    source, target, limit = sys.argv[1], sys.argv[2], float(sys.argv[3])
    with open(source, "rb") as handle:
        content = trim(handle.read(), limit)
    with open(target, "wb") as handle:
        handle.write(content)
