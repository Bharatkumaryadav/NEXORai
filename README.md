# NEXUSai

Turns notes into a multiple-choice quiz using Google Gemini, with a 3D knowledge network built in Three.js.

## Run it on your computer

1. `npm install`
2. Copy `.env.example` to `.env` and paste your key from https://aistudio.google.com/apikey after `GEMINI_API_KEY=`
3. `npm run dev`, then open http://localhost:5173

`npm run dev:mock` runs the site with sample questions and no key. `npm test` runs the server tests.

## Put it online

Use a host that runs a Node server (22.18 or newer), such as Render, Railway or Fly.io.
Static hosts will not work, and hosts with small request limits (for example Vercel functions) cannot accept 50 MB files.

- Build command: `npm install --include=dev && npm run build`
- Start command: `npm start`
- Environment variables: `GEMINI_API_KEY`, `TRUST_PROXY=1`, and any limits from `.env.example`
- Run one instance. Usage limits and upload records are kept in memory, so they reset on restart and are not shared between instances.

Before you share the link:

- Set a spending limit for the key's project in Google's billing settings. The built-in limits count quizzes, not cost, and one long file can use many tokens.
- Read the Gemini API terms: https://ai.google.dev/gemini-api/terms. They restrict apps aimed at under-18s and require a paid plan for apps offered to users in the EEA, Switzerland or the UK.

## Where things are

- `server/` keeps the key, streams uploads to Gemini, enforces limits, and checks the questions
- `shared/files.ts` file types, size limits and question counts
- `src/scene.ts` the 3D network
- `src/` the rest of the interface
# NEXORai
