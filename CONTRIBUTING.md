# Contributing

Fixture profiles for popular lights are the easiest and most useful contribution. Put a new file in `fixtures/` named `maker-model-modeNch.json` (for example `acme-par64-6ch.json`). Check it against the maker's manual, and say in the pull request whether you tried it on the real light. Do not copy channel charts word for word from a manual that is not freely licensed: the channel numbers themselves are facts, and the profile only needs those.

## Other ways to help

- **A DMX driver.** A driver is a small program that reads 512-byte frames on stdin and sends them to the interface. `src/drivers/soundswitch_micro.py` is the model. To add one, register it in `src/server.js` where `dmx.driver` is checked, and document it in the README.
- **Audio setups.** If you got a mixer working, add a short section to `docs/AUDIO.md` with the `config.json` that worked.
- **Bugs.** Include the output of `journalctl -u beatlights -n 50`.

## Tests

`npm test` must pass. The shows are covered by `test/geometry_test.js` (many rig shapes, no stray channels) and `test/safety_test.js` (only channels named in a profile are ever written). If you change a show, keep both green.
