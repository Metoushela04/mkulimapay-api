# Backend Vercel — Mkulima Pay

Backend serverless autonome pour les API HALISI Finance.

## Fichiers

```text
api/index.ts          Handler Vercel et routes HTTP
server/halisiProxy.ts  Validation et proxy sécurisé HALISI
vercel.json           Routage /api/* et configuration de la fonction
public/index.html     Page d'accueil du service
```

## Déploiement

1. Pousser ce dossier à la racine d'un dépôt GitHub.
2. Dans Vercel : **Add New → Project**, puis importer le dépôt.
3. Ajouter les variables d'environnement :

```env
HALISI_API_KEY=la_cle_de_l_evenement
HALISI_API_BASE_URL=https://api.halisi.ai/v1
```

Optionnel :

```env
GEMINI_API_KEY=ta_cle_gemini
ALLOWED_ORIGINS=https://ton-frontend.example
```

4. Déployer. Vercel utilise `vercel.json`.
5. Vérifier `https://ton-projet.vercel.app/api/health`.

## Routes

- `GET /api/health`
- `POST /api/halisi/biometric-enrollment`
- `POST /api/halisi/biometric-verification`
- `POST /api/halisi/credit-risk-assessment`
- `POST /api/assistant`

## Connecter le frontend

Dans le projet Expo :

```env
EXPO_PUBLIC_API_URL="https://ton-projet.vercel.app"
```

Puis reconstruire avec `npm run build`.

La clé HALISI reste uniquement dans les variables Vercel. Ne jamais la mettre dans une variable `EXPO_PUBLIC_*`.
