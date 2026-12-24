# LatticePost: post-quantum end-to-end email

LatticePost is a quantum-secure email client for the Smart India Hackathon 2025 problem SIH25179 (ISRO).
It adds real end-to-end post-quantum encryption (X-Wing hybrid ML-KEM-768 + X25519, ML-DSA-65 signatures,
forward-secret signed prekeys) to a Gmail/Outlook client and fixes several security issues in the starting code. See **[README-ENHANCEMENTS.md](README-ENHANCEMENTS.md)** for the changes and **[docs/USAGE.md](docs/USAGE.md)** for how to use and run it.

```
Qumail/                Next.js web client (Gmail / Outlook)
SIH_BACKEND/           Express API: Gmail sending, QKD simulator modes, public-key directory
packages/pqmail-core/  Post-quantum E2E crypto library (browser + Node) with tests
electron/              Desktop wrapper
```

Quick start: `npm run setup`, copy `SIH_BACKEND/.env.example` to `.env`, then `npm run start:dev-separate`.
