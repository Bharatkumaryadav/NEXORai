# NEXUSai

Turns notes into a multiple-choice quiz using Google Gemini, with a 3D knowledge network built in Three.js.

## Run it on your computer

1. `npm install`
2. Create a file named `.env` containing `GEMINI_API_KEY=` followed by your key from https://aistudio.google.com/apikey. Optional settings: `GEMINI_MODELS`, `QUIZZES_PER_HOUR` and `QUIZZES_PER_DAY`
3. `npm run dev`, then open http://localhost:5173

`npm run dev:mock` runs the site with sample questions and no key. `npm test` runs the server tests.

## Put it online

### Vercel

1. Import the GitHub repository. `vercel.json` already holds the build settings.
2. In Settings > Environment Variables, add `GEMINI_API_KEY`, then redeploy. Without this the site cannot make quizzes.
3. Share the main address from the project's Domains list. Links with random letters in them belong to a single deployment and may ask visitors to sign in to Vercel.

Vercel can run several copies of the server, and each keeps its own count, so the quiz limits are approximate there.

### Render, Railway or another Node host

- Build command: `npm install --include=dev && npm run build`
- Start command: `npm start`
- Environment variables: `GEMINI_API_KEY` and `TRUST_PROXY=1`
- Run one instance. Usage limits are kept in memory and reset on restart. `render.yaml` sets this up for Render.

Before you share the link:

- Set a spending limit for the key's project in Google's billing settings. The built-in limits count quizzes, not cost, and one long file can use many tokens.
- Read the Gemini API terms: https://ai.google.dev/gemini-api/terms. They restrict apps aimed at under-18s and require a paid plan for apps offered to users in the EEA, Switzerland or the UK.

## Where things are

- `server/` keeps the key, opens one-time upload addresses, enforces limits, and checks the questions
- `api/index.ts` runs the same server code on Vercel
- `shared/files.ts` file types, size limits and question counts
- `src/scene.ts` the 3D network
- `src/` the rest of the interface
# NEXORai
