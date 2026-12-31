# The logins file

`monocypher.c`, `monocypher.h` and `LICENSE-monocypher.md` are the unchanged files `src/monocypher.c`, `src/monocypher.h` and `LICENCE.md` of [Monocypher 4.0.3](https://github.com/LoupVaillant/Monocypher/tree/4.0.3). Never edit them. SHA-256:

```
f1f838cdd483bdebe0df0ff5c5ed60535e496f769c6a2f933ac4c0b114207123  monocypher.c
fcaf6ed771358bb4f40fba016f6518ae86ec02b1b877d2cc35ad92d3a26fd7b3  monocypher.h
a5781770269d2516e52ba4863f790c10a16da4089a1e81823aee19ff1e9026b0  LICENSE-monocypher.md
```

## Isaac's own part

`store.c` locks the file and writes it safely, `body.c` knows what may stand inside, and `store.h` says how to use both. The app compiles these two and `monocypher.c`. On the Mac, link the Security framework too.

The tests are in `test/isaac/logins/`. They need a C compiler and are skipped without one. `npm run test:logins` runs them in a container without a network, once as they are and once with the address and undefined-behaviour sanitizers.
