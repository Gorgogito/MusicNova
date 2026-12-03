"""Limpieza de la transcripción polifónica: armónicos, notas flojas y máximo de voces."""

from musicnova_ai.tasks.transcription import clean_polyphonic


def note(start, end, pitch, velocity):
    return {"start": start, "end": end, "pitch": pitch, "velocity": velocity}


def pitches(notes):
    return [n["pitch"] for n in notes]


def test_empty_and_untouched_by_default_options():
    assert clean_polyphonic([]) == []
    notes = [note(0, 1, 60, 80), note(0, 1, 72, 40)]
    # Sin armónicos, sin máximo y sin umbral no se quita nada.
    assert len(clean_polyphonic(notes, harmonics=False)) == 2


def test_octave_and_twelfth_harmonics_are_dropped():
    notes = [note(0, 1, 40, 100), note(0.01, 0.9, 52, 60), note(0.0, 0.9, 59, 50), note(0, 1, 47, 90)]
    # 52 (+12) y 59 (+19) son armónicos del 40; el 47 (una quinta) es otra nota.
    assert pitches(clean_polyphonic(notes)) == [40, 47]


def test_real_octave_doubling_is_kept_when_as_loud():
    notes = [note(0, 1, 40, 80), note(0, 1, 52, 80)]
    assert pitches(clean_polyphonic(notes)) == [40, 52]


def test_octave_played_later_is_not_a_harmonic():
    notes = [note(0, 1, 40, 100), note(0.5, 1, 52, 50)]
    assert pitches(clean_polyphonic(notes)) == [40, 52]


def test_quiet_notes_are_removed_relative_to_median():
    notes = [note(i, i + 0.5, 60 + i, 80) for i in range(5)] + [note(10, 10.5, 70, 10)]
    assert 70 not in pitches(clean_polyphonic(notes, harmonics=False, quiet=0.35))
    assert len(clean_polyphonic(notes, harmonics=False, quiet=0.35)) == 5


def test_max_voices_keeps_the_loudest_at_each_onset():
    chord = [note(0, 1, 40 + 3 * i, 50 + i) for i in range(8)]
    later = [note(1, 2, 60, 70)]
    out = clean_polyphonic(chord + later, harmonics=False, max_voices=6)
    assert len(out) == 7
    # De los 8 del acorde se quedan los 6 más fuertes (los dos más flojos caen).
    assert 40 not in pitches(out) and 43 not in pitches(out)
    assert out[-1]["pitch"] == 60


def test_input_is_not_modified():
    notes = [note(0, 1, 40, 100), note(0, 1, 52, 10)]
    clean_polyphonic(notes)
    assert len(notes) == 2 and notes[1]["pitch"] == 52


def test_harmonic_ratio_and_offsets_are_adjustable():
    notes = [note(0, 1, 40, 100), note(0, 0.9, 52, 70)]
    # Con 0,85 el +12 a 70/100 cae; con 0,5 se conserva; sin ese intervalo tampoco cae.
    assert pitches(clean_polyphonic(notes)) == [40]
    assert pitches(clean_polyphonic(notes, harmonic_ratio=0.5)) == [40, 52]
    assert pitches(clean_polyphonic(notes, harmonic_offsets=(19, 24))) == [40, 52]
