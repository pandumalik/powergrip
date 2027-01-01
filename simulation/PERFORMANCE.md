# Backend speed: before and after

Measured on 2027-01-01 17:17 UTC with `simulation/perf.mjs`, both versions in the same run, one after the other.

- **Before:** the backend as it was on 2027-01-01. **After:** lists send only what a list shows, plus the indexes in `backend/migrations/20270101000002_add_list_indexes.sql`.
- **Machine:** Intel(R) Core(TM) i7-1065G7 CPU @ 1.30GHz, 4 threads, 16 GB. Release builds. Postgres 17 in Docker with its data in memory.
- **Data:** made up, and identical for both versions.
- **Time** is the middle value of up to 40 requests, one at a time, after 3 warm-up requests, including reading the whole answer. Very slow requests stop after 5 seconds, so they have fewer samples. **Requests/s** is measured with 8 requests at a time.
- Differences of a few milliseconds are noise. The health check was not changed and shows how much results vary.

## Large company

2000 servers, 200 employees, 300 projects, 50 clients, 20000 access grants, 40000 history entries, 100000 audit log entries.

| Request | Time before | Time after | 95% within, before | 95% within, after | Size before | Size after | Requests/s before | Requests/s after |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Health check (control, not optimized) | 1.8 ms | 1.7 ms | 2.8 ms | 2.1 ms | 0 KB | 0 KB | 1,288 | 1,651 |
| Inventory list | 1,951 ms | 55.7 ms | 1,956 ms | 80.4 ms | 10,611 KB | 1,344 KB | 1.0 | 27.8 |
| Inventory list, as Employee | 766 ms | 55.2 ms | 811 ms | 73.0 ms | 7,134 KB | 1,344 KB | 2.2 | 32.2 |
| One server | 7.2 ms | 7.4 ms | 11.7 ms | 14.7 ms | 8 KB | 8 KB | 346 | 455 |
| Recent changes | 34.9 ms | 6.9 ms | 43.7 ms | 10.5 ms | 26 KB | 26 KB | 76.8 | 411 |
| Project list | 65.7 ms | 10.7 ms | 97.3 ms | 19.8 ms | 1,033 KB | 187 KB | 26.7 | 183 |
| Client list | 13.6 ms | 6.4 ms | 23.7 ms | 14.4 ms | 141 KB | 37 KB | 168 | 414 |
| Employee list | 178 ms | 11.2 ms | 224 ms | 17.2 ms | 3,612 KB | 93 KB | 8.9 | 233 |
| Access list | 644 ms | 685 ms | 710 ms | 809 ms | 18,784 KB | 18,491 KB | 2.2 | 2.3 |
| Audit log | 40.8 ms | 6.0 ms | 46.8 ms | 9.4 ms | 69 KB | 69 KB | 40.5 | 358 |
| Write: add a server | 12.2 ms | 10.1 ms | 18.0 ms | 23.1 ms | 1 KB | 1 KB | 216 | 313 |
| Write: request access | 14.0 ms | 16.2 ms | 17.6 ms | 41.5 ms | 1 KB | 1 KB | 216 | 251 |

## Small company

100 servers, 30 employees, 20 projects, 5 clients, 300 access grants, 500 history entries, 1500 audit log entries.

| Request | Time before | Time after | 95% within, before | 95% within, after | Size before | Size after | Requests/s before | Requests/s after |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Health check (control, not optimized) | 2.3 ms | 2.3 ms | 3.6 ms | 2.9 ms | 0 KB | 0 KB | 1,726 | 1,115 |
| Inventory list | 17.0 ms | 10.5 ms | 36.4 ms | 27.7 ms | 272 KB | 67 KB | 88.9 | 300 |
| Inventory list, as Employee | 23.0 ms | 7.4 ms | 32.6 ms | 11.1 ms | 221 KB | 67 KB | 86.1 | 278 |
| One server | 7.4 ms | 7.0 ms | 10.4 ms | 18.1 ms | 3 KB | 3 KB | 456 | 569 |
| Recent changes | 7.5 ms | 6.8 ms | 11.9 ms | 11.9 ms | 26 KB | 26 KB | 398 | 368 |
| Project list | 8.4 ms | 5.8 ms | 14.7 ms | 8.4 ms | 55 KB | 12 KB | 250 | 561 |
| Client list | 6.0 ms | 5.4 ms | 9.2 ms | 10.6 ms | 11 KB | 4 KB | 506 | 607 |
| Employee list | 9.3 ms | 6.2 ms | 20.1 ms | 12.3 ms | 67 KB | 14 KB | 202 | 466 |
| Access list | 15.8 ms | 14.8 ms | 24.3 ms | 63.7 ms | 280 KB | 276 KB | 119 | 137 |
| Audit log | 7.7 ms | 6.7 ms | 13.7 ms | 11.7 ms | 69 KB | 69 KB | 320 | 323 |
| Write: add a server | 10.9 ms | 10.7 ms | 19.1 ms | 18.5 ms | 1 KB | 1 KB | 301 | 316 |
| Write: request access | 14.5 ms | 16.8 ms | 26.2 ms | 23.7 ms | 1 KB | 1 KB | 256 | 228 |

## Run it again

```bash
cd backend && cargo build --release
node simulation/perf.mjs result.json before=<old binary> after=backend/target/release/powergrip-backend
```
