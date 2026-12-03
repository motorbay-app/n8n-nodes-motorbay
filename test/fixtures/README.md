# Test fixtures

Answers captured from api.motorbay.app on 16 Oct 2026, the same set
Motorbay's other integrations test against. The plate, VIN and vehicle id
are replaced by made-up ones: plate `AB12345`, VIN `WMB00000000000001`,
vehicle id `9000000000000001`. Request and trace ids are zeroed. The
other fields are the public registry data of one ordinary car.

`AB12345` is also the example plate in Motorbay's API docs, and it is a
real registered car. Its real data differs from these files: they only
pair that plate with the captured answer so the tests have one plate
that is found.
