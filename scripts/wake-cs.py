#!/usr/bin/env python3
"""Local Czech wake detector. Czech speech stays on the device."""
import argparse
import json
import os
import selectors
import signal
import subprocess
import sys
import time

import vosk

NAMES = {"emil": "emil", "emil e": "emil", "si si": "sisi", "sí sí": "sisi", "jsi si": "sisi"}
REQUESTS = {"mluv hlasitěji": "louder", "mluv potichu": "quieter", "mluv tiše": "quieter",
            "domů": "home", "zavři web": "home",
            **{verb + suffix: "pause_media" for verb in ("vypni", "zastav")
               for suffix in ("", " meteor", " rádio", " rozhlas")}}
# "ukonči" and "poslech" are absent from the installed Czech lexicon.
# The decoder uses the closest available pronunciations for that whole phrase.
LOCAL_COMMANDS = {"pusť meteor": "play_meteor", "otevři galerii": "open_gallery", "zavři galerii": "close_gallery",
                  "otevři kalendář": "open_calendar", "zavři kalendář": "close_calendar",
                  "odložit připomínku": "snooze_calendar", "potvrď připomínku": "dismiss_calendar",
                  "ukončí po slech": "pause_media", "ukončí poslechl": "pause_media"}
DISTRACTORS = ("dobrý den", "dnes je venku krásné počasí", "proč jsi si to vzala",
               "ty jsi si to", "já jsem", "to je", "prosím", "hej ty", "hej počkej",
               "dej mi", "dej si sýr", "dej si", "nejsem si jistá", "hej jsi doma",
               "hej miloši", "hej jsi si jistá", "hej martine", "hej petře", "[unk]")


# Unrelated speech, hesitation and corrections must have competing hypotheses.
ANSWER_GRAMMAR = json.dumps([
    "ano", "ano prosím", "jo", "jo prosím", "ne", "ne díky", "ne děkuji",
    "ne děkuju", "zrušit", "zruš to",
    "ano ale až zítra", "ano vlastně ne", "ne teď", "já nevím", "počkej",
    "to ještě nevím", "ráno", "jano", "no", "jenom", "haló", "dobrý den",
    "stačí říct ano", "opravdu mám rodině napsat aby zavolala", "[unk]"
], ensure_ascii=False)


PHONE_ANSWER_GRAMMAR = json.dumps([
    *json.loads(ANSWER_GRAMMAR), "přijmout hovor", "přijmi hovor", "zvedni telefon",
    "odmítnout hovor", "ne přijmout hovor",
    "volá rodina", "volá druhý kontakt", "někdo vám volá", "chcete hovor přijmout",
    "přijmout hovor nebo odmítnout hovor", "ještě ne", "možná později"
], ensure_ascii=False)


def phrases():
    table = {}
    for name, profile in NAMES.items():
        address = "hej " + name
        table[address] = (profile, None)
        for request, direction in REQUESTS.items():
            table[address + " " + request] = (profile, direction)
    # The small Czech model sometimes merges the two syllables of Sisi.
    # Accept that pronunciation only with a complete, named playback command.
    for request, direction in REQUESTS.items():
        if direction == "pause_media" and " " in request:
            table["hej si " + request] = ("sisi", direction)
    return table


def grammar_for(table):
    # Give the decoder competing choices for names heard in ordinary speech.
    other_names = [prefix + name for prefix in ("", "ahoj ", "haló ", "hele ") for name in NAMES]
    return json.dumps([*table, *LOCAL_COMMANDS, *DISTRACTORS, *other_names,
                       "v galerii", "o galerii", "otevři dveře", "zavři dveře",
                       "včera jsme byli v galerii", "ten pořad končí", "po obědě",
                       "dnes dávají meteor", "ten meteor", "pusť mě", "pusť rádio"], ensure_ascii=False)


def emit(kind, **fields):
    print(json.dumps(dict(type=kind, **fields), ensure_ascii=False), flush=True)


def detect(result, table):
    words = result.get("result", [])
    match = table.get(result.get("text", ""))
    if not match or len(words) < 2 or words[0]["word"] != "hej":
        return None
    prefix_threshold = 0.92 if match[0] == "sisi" else 0.76
    if words[0]["conf"] < prefix_threshold:
        return None
    # si and sí are competing spellings of Sisi, so confidence can split between them.
    minimum = 0.38 if match[0] == "sisi" else 0.65
    if match == ("sisi", "pause_media") and len(words) >= 4:
        # Spelling splits confidence between si / sí / jsi. A clear command
        # gives us independent evidence without relaxing bare-name wakeups.
        if min(w["conf"] for w in words[-2:]) >= 0.8:
            minimum = 0.30
    if min(w["conf"] for w in words[1:]) < minimum:
        return None
    return match


PHONE_COMMANDS = {
    "hej " + name + " zavolej " + contact: (profile, action)
    for name, profile in NAMES.items()
    for contact, action in (("prvnímu kontaktu", "call_david"), ("druhému kontaktu", "call_honza"), ("třetímu kontaktu", "call_third"))
}

def detect_phone(result):
    words = result.get("result", [])
    if len(words) >= 4 and min(w["conf"] for w in words[-2:]) >= 0.85:
        return detect(result, PHONE_COMMANDS)
    return None


def microphone_target():
    nodes = json.loads(subprocess.check_output(["pw-dump"], timeout=6))
    sources = [node["info"]["props"] for node in nodes
               if node.get("type") == "PipeWire:Interface:Node"
               and (node.get("info") or {}).get("props", {}).get("media.class") == "Audio/Source"]
    for source in sources:
        name = source.get("node.name", "")
        if "xvf3800" in name.lower():
            return name
    if sources:
        return next((s["node.name"] for s in sources if s.get("node.name", "").startswith("alsa_input.usb-")),
                    sources[0]["node.name"])
    raise RuntimeError("No capture microphone available")


def run(path):
    vosk.SetLogLevel(-1)
    model = vosk.Model(path)
    table = phrases()
    grammar = grammar_for(table)
    recognizer = vosk.KaldiRecognizer(model, 16000, grammar)
    recognizer.SetWords(True)
    phone_recognizer = vosk.KaldiRecognizer(model, 16000, grammar_for({**table, **PHONE_COMMANDS}))
    phone_recognizer.SetWords(True)
    answer_recognizer = vosk.KaldiRecognizer(model, 16000, ANSWER_GRAMMAR)
    answer_recognizer.SetWords(True)
    phone_answer_recognizer = vosk.KaldiRecognizer(model, 16000, PHONE_ANSWER_GRAMMAR)
    phone_answer_recognizer.SetWords(True)
    phone_answer = False
    answer_id = None
    answer_ready = False
    recorder = subprocess.Popen(["pw-record", "--target", microphone_target(),
                                 "--properties", '{"node.dont-fallback":true}', "--raw", "--rate=16000", "--channels=1",
                                 "--format=s16", "--latency=100ms", "-"],
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    paused = False
    controls = b""
    ready = False
    allowed_after = 0
    try:
        with selectors.DefaultSelector() as poll:
            poll.register(recorder.stdout, selectors.EVENT_READ, "audio")
            poll.register(sys.stdin, selectors.EVENT_READ, "control")
            while True:
                for key, _ in poll.select(timeout=3):
                    if key.data == "control":
                        data = os.read(sys.stdin.fileno(), 4096)
                        if not data:
                            return
                        controls += data
                        while b"\n" in controls:
                            raw, controls = controls.split(b"\n", 1)
                            command = raw.decode("ascii")
                            phone_answer = command.startswith("phone-answer ")
                            answer_id = command[13:] if phone_answer else command[7:] if command.startswith("answer ") else None
                            answer_ready = False
                            paused = command == "pause"
                            answer_recognizer.Reset()
                            phone_answer_recognizer.Reset()
                            phone_recognizer.Reset()
                            recognizer.Reset()
                            allowed_after = time.monotonic() + (0.25 if answer_id else 0.7)
                        continue
                    chunk = os.read(recorder.stdout.fileno(), 6400)
                    if not chunk:
                        raise RuntimeError("USB microphone unavailable")
                    if not ready:
                        emit("ready", model="Hej Emile / Hej Sisi", engine="vosk")
                        ready = True
                    if paused or time.monotonic() < allowed_after:
                        continue
                    if answer_id:
                        if not answer_ready:
                            answer_ready = True
                            emit("answer-ready", id=answer_id)
                        current_answer = phone_answer_recognizer if phone_answer else answer_recognizer
                        if current_answer.AcceptWaveform(chunk):
                            result = json.loads(current_answer.Result())
                            words = result.get("result", [])
                            if words:
                                emit("callback-heard", id=answer_id, text=result.get("text", ""),
                                     accepted=len(words) <= 3 and all(w["conf"] >= 0.80 for w in words),
                                     confidence=min(w["conf"] for w in words))
                        continue
                    ready_phone = phone_recognizer.AcceptWaveform(chunk)
                    ready_main = recognizer.AcceptWaveform(chunk)
                    if ready_phone or ready_main:
                        spoken_phone = phone_recognizer.Result() if ready_phone else phone_recognizer.FinalResult()
                        phone_recognizer.Reset()
                        phone = detect_phone(json.loads(spoken_phone))
                        if phone:
                            emit("wake", profile=phone[0], direction=phone[1])
                            recognizer.Reset()
                            allowed_after = time.monotonic() + 4
                            continue
                    if ready_main:
                        result = json.loads(recognizer.Result())
                        command = LOCAL_COMMANDS.get(result.get("text"))
                        words = result.get("result", [])
                        # Two pronunciations compete for "poslech" in this model.
                        # Only relax that suffix when the action verb is clear.
                        minimum = 0.68 if command == "pause_media" and words and words[0]["conf"] >= 0.90 else 0.78
                        if command and len(words) >= 2 and min(w["conf"] for w in words) >= minimum:
                            emit("local-command", action=command)
                            recognizer.Reset()
                            allowed_after = time.monotonic() + 0.35
                            continue
                        match = detect(result, table)
                        if match:
                            emit("wake", profile=match[0], direction=match[1])
                            recognizer.Reset()
                            allowed_after = time.monotonic() + 4
    finally:
        recorder.terminate()
        try:
            recorder.wait(timeout=2)
        except subprocess.TimeoutExpired:
            recorder.kill()
            recorder.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    args = parser.parse_args()
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    run(args.model)
