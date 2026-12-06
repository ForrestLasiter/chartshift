# Transposing regression charts

Each chart here is a pair of files:

- `<name>.<up|down><semitones>.txt`: a chord chart in Ultimate Guitar layout
  (chords on their own line above the words), in its original key;
- `<name>.<up|down><semitones>.expected.txt`: the same chart transposed by
  another app (or checked by hand), e.g. `up2` = two half steps up.

`test/transpose.test.mjs` transposes every original through each of
ChartShift's paths (a typed song, a pasted song, and a chart opened from a
PDF or scan) and checks that every chord comes out as in the expected file,
in order, with none skipped. To add a song that went wrong at church, save
its chart and the correct transposition from another app here as a new pair.
Only public-domain words belong in this public repository.
