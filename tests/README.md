# tests/

Node tests with a mock of the PixInsight objects (`harness.js`), so the engine
can be checked without PixInsight:

```
node tests/run.js      # all of them
```

| File | What it checks |
|---|---|
| `t3.js` | command line splitting, pipeline line text, round trip, naming |
| `t4.js` | FITS reading and writing, the geometry guards |
| `t5.js` | GraXpert's padding, cropping it back, copying into a view |
| `t6.js` | the same against a FITS file GraXpert really wrote |

`mkfits.js` writes test FITS files, `harness.js` is the mock.
