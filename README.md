# Mkulima Pay — API backend séparé

Ce dossier est un serveur Node.js/Express autonome. Il peut être déployé sur Render sans embarquer l’application Expo.

## Routes

- `GET /` : informations du service ;
- `GET /api/health` : état et présence de la clé HALISI ;
- `POST /api/halisi/biometric-enrollment` ;
- `POST /api/halisi/biometric-verification` ;
- `POST /api/halisi/credit-risk-assessment` ;
- `POST /api/assistant` : optionnel, nécessite `GEMINI_API_KEY`.

La clé HALISI reste exclusivement sur ce serveur.

## Test local

```bash
cd backend
cp .env.example .env
# Renseigner HALISI_API_KEY dans .env
npm install
npm run dev
```

Le serveur écoute sur `http://localhost:3000`. Vérification :

```bash
curl http://localhost:3000/api/health
```

## Déploiement sur Render

1. Pousser ce dossier dans un dépôt GitHub, seul ou dans le dépôt Mkulima Pay.
2. Dans Render : **New → Web Service**.
3. Si le backend est dans le dépôt Mkulima Pay, définir **Root Directory** sur `backend`.
4. Configurer :
   - **Runtime** : Node ;
   - **Build Command** : `npm ci --include=dev && npm run build` ;
   - **Start Command** : `npm start` ;
   - **Health Check Path** : `/api/health`.
5. Ajouter les variables d’environnement :

```env
HALISI_API_KEY=la_cle_de_l_evenement
HALISI_API_BASE_URL=https://api.halisi.ai/v1
ALLOWED_ORIGINS=https://votre-frontend.example,http://localhost:3000
NODE_VERSION=22.13.0
```

`GEMINI_API_KEY` est facultative. Ne jamais ajouter `HALISI_API_KEY` avec un préfixe `EXPO_PUBLIC_`.

Render fournit automatiquement la variable `PORT`. Le serveur l’utilise et écoute sur `0.0.0.0`.

## Brancher l’application Expo

Dans le fichier `.env` du projet principal :

```env
EXPO_PUBLIC_API_URL="https://mkulima-pay-api.onrender.com"
```

Sans slash final. Cette variable doit pointer vers **votre backend**, pas vers `api.halisi.ai`.

Reconstruire ensuite l’application :

```bash
npm run build
```

`src/services/apiClient.ts` ajoute automatiquement `/api/halisi/...` à cette URL. L’assistant utilise également cette même base via `apiUrl()`.

## Frontend sur Vercel

Le frontend Expo Web peut être déployé séparément sur Vercel :

- **Build Command** : `npm run build` ;
- **Output Directory** : `dist` ;
- variable de build : `EXPO_PUBLIC_API_URL=https://mkulima-pay-api.onrender.com`.

Ajouter ensuite le domaine Vercel exact dans `ALLOWED_ORIGINS` sur Render, puis redéployer le backend.

Le backend Express persistant est plus simple à héberger sur Render. Sur Vercel, il faudrait le convertir en fonctions serverless plutôt que d’exécuter directement `node dist/index.js`.