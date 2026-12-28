# TalentTrust Frontend

## Live

- Website: https://talenttrust-frontend.vercel.app
- Docs: https://talenttrust-frontend.vercel.app/docs
- API: https://talenttrust-backend.vercel.app (Swagger UI at [/docs](https://talenttrust-backend.vercel.app/docs))
- Contract (Stellar testnet): [`CCZMIVUBMG5SBC47SDTC32RWLBJ2HW2DCFVWJEOKCH2IFJBZGBKTXK5W`](https://stellar.expert/explorer/testnet/contract/CCZMIVUBMG5SBC47SDTC32RWLBJ2HW2DCFVWJEOKCH2IFJBZGBKTXK5W)

Web app for TalentTrust, a milestone-based freelancer escrow protocol on Stellar. Built with Next.js
(App Router), React and plain CSS with automatic light/dark themes.

## Pages

Every `page.tsx` route under `src/app/`. All of them are public: there is no login
route and no middleware gate, and the pages that need a wallet ask for it inline.

| Route | Source | Description |
| --- | --- | --- |
| `/` | `src/app/page.tsx` | Product landing page: how it works, features, live deployment details |
| `/contracts` | `src/app/contracts/page.tsx` | Escrow dashboard: create, fund, release, dispute, cancel and rate against the live API |
| `/contracts/[id]` | `src/app/contracts/[id]/page.tsx` | Escrow detail: title, parties, payment progress, dispute state and links to activity and statement. Non-numeric ids render the 404 page |
| `/contracts/[id]/activity` | `src/app/contracts/[id]/activity/page.tsx` | On-chain events emitted by the escrow contract for one escrow, oldest first |
| `/contracts/[id]/statement` | `src/app/contracts/[id]/statement/page.tsx` | Printable escrow statement: payout ledger, totals, budget reconciliation warning and CSV/JSON downloads |
| `/contracts/onchain` | `src/app/contracts/onchain/page.tsx` | Index of escrows stored directly on Stellar, keyed by the connected wallet |
| `/contracts/onchain/[id]` | `src/app/contracts/onchain/[id]/page.tsx` | Direct Soroban panel for one escrow id: fund, release or reclaim a milestone, cancel. Every action button disables while a transaction is in flight |
| `/arbiter` | `src/app/arbiter/page.tsx` | Arbiter console: review and resolve open escrow disputes as the contract arbiter |
| `/freelancers` | `src/app/freelancers/page.tsx` | Freelancer leaderboard ranked by completed, paid escrow work |
| `/freelancers/[address]` | `src/app/freelancers/[address]/page.tsx` | Freelancer profile: on-chain reputation, client reviews, completed escrows. Invalid Stellar addresses render the 404 page |
| `/profile/statement` | `src/app/profile/statement/page.tsx` | Cross-escrow statement for the connected wallet, with totals derived from fetched escrow records |
| `/reputation` | `src/app/reputation/page.tsx` | Freelancer reputation lookup |
| `/stats` | `src/app/stats/page.tsx` | Public protocol totals and status breakdown from the API |
| `/status` | `src/app/status/page.tsx` | Live health of the API, the Soroban RPC endpoint and the escrow contract |
| `/offline` | `src/app/offline/page.tsx` | Service-worker fallback when a navigation fails offline, with a retry button |
| `/docs` | `src/app/docs/page.tsx` | Product overview, architecture, lifecycle, usage, API and contract reference |

Shared and non-page files that shape every route:

| File | What it does |
| --- | --- |
| `src/app/layout.tsx` | Root shell: header, footer, providers, theme and metadata from `src/lib/metadata.ts` |
| `src/app/not-found.tsx`, `src/app/error.tsx`, `src/app/global-error.tsx` | 404 and error boundaries; `src/app/contracts/error.tsx` scopes the dashboard segment |
| `src/app/sitemap.ts` | `/sitemap.xml`, built from `PUBLIC_STATIC_ROUTES` |
| `src/app/robots.ts` | `/robots.txt`, built from the same list, and disallows `/offline` and `/contracts/onchain/` |
| `src/app/manifest.ts` | `/manifest.webmanifest` for PWA installability |

The header navigation is defined in `src/lib/nav.json`, and `scripts/check-links.mjs`
fails the test suite when a link in that file or in `src/` points at a route with
no `page.tsx`.

## Configuration

Every variable is optional in development and in previews, because the defaults
point at the live deployments. Each one is resolved in exactly one place:

- `src/lib/metadata.ts` resolves `NEXT_PUBLIC_SITE_URL`.
- `src/lib/site.ts` resolves `NEXT_PUBLIC_API_URL` and re-exports the Stellar values.
- `src/lib/stellar/config.ts` resolves the network, RPC URL, contract id and passphrase.

`.env.example` lists the canonical names. All of them are `NEXT_PUBLIC_*`, so they
are inlined at build time: set them before `npm run build` and rebuild after a
change, since a running deployment will not pick up a new value.

| Variable | Type | Default | Notes |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | absolute URL | `https://talenttrust-frontend.vercel.app` | Public frontend origin used as `metadataBase` so Open Graph and canonical URLs resolve absolutely. Unset or empty falls back to the production URL; an invalid absolute URL fails configuration loading |
| `NEXT_PUBLIC_API_URL` | absolute URL | `https://talenttrust-backend.vercel.app` | Backend API base URL. A trailing slash is stripped |
| `NEXT_PUBLIC_MOCK_API` | `0` or `1` | `0` | Set to `1` to run the dashboard against a deterministic, stateful in-memory API in the browser. |
| `NEXT_PUBLIC_STELLAR_NETWORK` | `testnet` \| `mainnet` \| `futurenet` (also accepts `public`) | `testnet` | Normalised to lower case. Any unrecognised value falls back to `testnet` |
| `NEXT_PUBLIC_STELLAR_RPC_URL` | URL | Per network, see below | Soroban RPC endpoint. A trailing slash is stripped |
| `NEXT_PUBLIC_STELLAR_CONTRACT_ID` | Stellar contract id (`C…`) | `CCZMIVUBMG5SBC47SDTC32RWLBJ2HW2DCFVWJEOKCH2IFJBZGBKTXK5W` | Deployed escrow contract |
| `NEXT_PUBLIC_NETWORK_PASSPHRASE` | string | Derived from `NEXT_PUBLIC_STELLAR_NETWORK` | Escape hatch for a custom network. Rarely needed |

The RPC URL default depends on the resolved network:

| `NEXT_PUBLIC_STELLAR_NETWORK` | Default `NEXT_PUBLIC_STELLAR_RPC_URL` |
| --- | --- |
| `testnet` | `https://soroban-testnet.stellar.org` |
| `mainnet` | `https://soroban.stellar.org` |
| `futurenet` | `https://rpc-futurenet.stellar.org` |

The passphrase default is the Stellar SDK `Networks` constant for the resolved
network (testnet: `Test SDF Network ; September 2015`), and the native XLM asset
contract id is derived from it, so switching networks never mixes ids.

### Legacy fallbacks

These older names are still read, but a canonical name above always wins when
both are set. They only exist so existing deployments keep working; prefer the
canonical name everywhere else.

| Legacy variable | Canonical replacement | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SOROBAN_RPC_URL` | `NEXT_PUBLIC_STELLAR_RPC_URL` | Legacy: still read as the second choice for the RPC URL |
| `NEXT_PUBLIC_CONTRACT_ID` | `NEXT_PUBLIC_STELLAR_CONTRACT_ID` | Legacy: still read as the second choice for the contract id |
| `NEXT_PUBLIC_ESCROW_CONTRACT_ID` | `NEXT_PUBLIC_STELLAR_CONTRACT_ID` | Legacy: still read as the third choice for the contract id |

Resolution order is first match wins:

1. Contract id: `NEXT_PUBLIC_STELLAR_CONTRACT_ID`, `NEXT_PUBLIC_CONTRACT_ID`,
   `NEXT_PUBLIC_ESCROW_CONTRACT_ID`, then the built-in testnet contract.
2. RPC URL: `NEXT_PUBLIC_STELLAR_RPC_URL`, `NEXT_PUBLIC_SOROBAN_RPC_URL`, then the
   per-network default.
3. Passphrase: `NEXT_PUBLIC_NETWORK_PASSPHRASE`, then the network constant.

For previews and custom domains, set `NEXT_PUBLIC_SITE_URL` to the absolute public
frontend URL before the build, so relative Open Graph and canonical URLs resolve
to that site instead of the production one.

## Development

```bash
npm ci
npm run dev     # http://localhost:3000
npm run lint    # type check
npm test        # verifies internal links and runs the Vitest unit tests
npm run build
```

## Deployment

Deployed on Vercel (`vercel deploy --prod`).

## License

MIT
