import express, { Request, Response, Router } from 'express';

const DEFAULT_BASE_URL = 'https://api.halisi.ai/v1';
const MAX_IMAGE_CHARS = 8_000_000;
const UPSTREAM_TIMEOUT_MS = 45_000;

const ANSWER_VALUES = {
  q001: ['less than 12 months', '12-24 months', 'Over 24 months'],
  q002: ['Owner', 'Tenant'],
  q003: ['Always repaid on time', 'Occasional late repayments', 'Previous default'],
  q004: ['No existing debt', 'Moderate existing debt', 'High existing debt'],
  q005: ['Stable throughout the year', 'Seasonal but predictable', 'Irregular or unpredictable'],
  q006: ['More than 6 months of expenses', '1-6 months of expenses', 'No meaningful reserve'],
  q007: ['Multiple independent income sources', 'Two income sources', 'Single income source'],
  q008: ['Increasing', 'Stable', 'Declining'],
  q009: ['Consistently positive', 'Variable but generally positive', 'Frequently negative'],
  q010: ['Diversified customer base', 'Moderately concentrated', 'Highly dependent on one or few customers'],
} as const;

type AnswerKey = keyof typeof ANSWER_VALUES;

interface HalisiConfig {
  apiKey: string;
  baseUrl: string;
}

export function isHalisiConfigured(): boolean {
  const key = process.env.HALISI_API_KEY?.trim();
  return Boolean(key && key !== 'YOUR_EVENT_API_KEY' && key !== 'MY_HALISI_API_KEY');
}

function getConfig(): HalisiConfig | null {
  const apiKey = process.env.HALISI_API_KEY?.trim();
  if (!apiKey || !isHalisiConfigured()) return null;
  const baseUrl = (process.env.HALISI_API_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/$/, '');
  return { apiKey, baseUrl };
}

function badRequest(res: Response, error: string, message: string, field?: string): void {
  res.status(400).json({ error, message, ...(field ? { field } : {}) });
}

interface ValidationFailure {
  code: string;
  message: string;
}

function validateImage(image: unknown): ValidationFailure | null {
  if (typeof image !== 'string' || image.length === 0) {
    return {
      code: 'missing_image',
      message: 'Le champ image doit contenir un JPEG encodé en Base64.',
    };
  }
  if (image.length > MAX_IMAGE_CHARS) {
    return {
      code: 'image_too_large',
      message: 'L’image dépasse la limite de 8 000 000 caractères.',
    };
  }
  const prefix = 'data:image/jpeg;base64,';
  const base64 = image.startsWith(prefix) ? image.slice(prefix.length) : image;
  if (!base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    return {
      code: 'invalid_base64',
      message: 'L’image doit être un Base64 JPEG valide, sans saut de ligne.',
    };
  }
  if (!base64.startsWith('/9j/')) {
    return {
      code: 'invalid_image_format',
      message: 'Le contenu doit être un JPEG, pas un PNG, HEIC ou un autre format.',
    };
  }
  return null;
}

function validateEnrollment(body: unknown): { image: string } | null {
  if (!body || typeof body !== 'object') return null;
  const { image } = body as { image?: unknown };
  return typeof image === 'string' && image.length > 0 ? { image } : null;
}

function validateVerification(
  body: unknown
): { image: string; identifier: string; signature: string } | null {
  if (!body || typeof body !== 'object') return null;
  const { image, identifier, signature } = body as Record<string, unknown>;
  if (typeof image !== 'string' || typeof identifier !== 'string' || typeof signature !== 'string') {
    return null;
  }
  return { image, identifier, signature };
}

function validateCredit(body: unknown): Record<string, unknown> | null {
  if (!body || typeof body !== 'object') return null;
  return body as Record<string, unknown>;
}

function validateAnswers(answers: unknown): ValidationFailure | null {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
    return {
      code: 'invalid_answers',
      message: 'Le champ answers doit être un objet JSON.',
    };
  }
  const record = answers as Record<string, unknown>;
  const expectedKeys = Object.keys(ANSWER_VALUES).sort();
  const actualKeys = Object.keys(record).sort();
  if (JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)) {
    return {
      code: 'invalid_question_ids',
      message: 'Le champ answers doit contenir exactement q001 à q010.',
    };
  }
  for (const key of expectedKeys as AnswerKey[]) {
    const value = record[key];
    if (typeof value !== 'string' || !(ANSWER_VALUES[key] as readonly string[]).includes(value)) {
      return {
        code: 'invalid_answer',
        message: `Valeur anglaise invalide pour ${key}.`,
      };
    }
  }
  return null;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callUpstream(
  config: HalisiConfig,
  path: string,
  payload: unknown
): Promise<globalThis.Response> {
  let lastResponse: globalThis.Response | null = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    try {
      const response = await fetch(`${config.baseUrl}${path}`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'Ocp-Apim-Subscription-Key': config.apiKey,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      lastResponse = response;

      const retryable = response.status === 500 || response.status === 502 || response.status === 503 || response.status === 504;
      if (!retryable || attempt === 1) {
        return response;
      }
      await delay(attempt === 0 ? 600 : 1200);
    } catch (error: unknown) {
      if (attempt === 1) {
        throw error;
      }
      await delay(600);
    } finally {
      clearTimeout(timer);
    }
  }

  if (!lastResponse) {
    throw new Error('Aucune réponse du service HALISI.');
  }
  return lastResponse;
}

async function forward(req: Request, res: Response, path: string, payload: unknown): Promise<void> {
  const config = getConfig();
  if (!config) {
    res.status(503).json({
      error: 'halisi_not_configured',
      message: 'HALISI_API_KEY n’est pas configurée sur le serveur.',
    });
    return;
  }

  try {
    const upstream = await callUpstream(config, path, payload);
    const requestId = upstream.headers.get('x-request-id');
    if (requestId) {
      res.setHeader('X-Request-ID', requestId);
    }

    const raw = await upstream.text();
    let data: unknown = null;
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch {
        data = {
          error: 'invalid_upstream_response',
          message: 'Le service HALISI a renvoyé une réponse non JSON.',
        };
      }
    }

    res.status(upstream.status).json(data ?? {});
  } catch (error: unknown) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    res.status(aborted ? 504 : 502).json({
      error: aborted ? 'upstream_timeout' : 'upstream_unavailable',
      message: aborted
        ? 'Le service HALISI a dépassé le délai maximal.'
        : 'Impossible de joindre le service HALISI.',
    });
  }
}

export function createHalisiRouter(): Router {
  const router = Router();
  router.use(express.json({ limit: '12mb' }));

  router.post('/biometric-enrollment', async (req: Request, res: Response) => {
    const body = validateEnrollment(req.body);
    if (!body) {
      badRequest(res, 'missing_image', 'Fournissez une chaîne JPEG Base64 non vide.', 'image');
      return;
    }
    const imageError = validateImage(body.image);
    if (imageError) {
      badRequest(res, imageError.code, imageError.message, 'image');
      return;
    }
    await forward(req, res, '/biometric-enrollment', { image: body.image });
  });

  router.post('/biometric-verification', async (req: Request, res: Response) => {
    const body = validateVerification(req.body);
    if (!body) {
      badRequest(res, 'invalid_request', 'Les champs image, identifier et signature sont requis.');
      return;
    }
    const imageError = validateImage(body.image);
    if (imageError) {
      badRequest(res, imageError.code, imageError.message, 'image');
      return;
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.identifier)) {
      badRequest(res, 'invalid_identifier', 'Utilisez l’UUID reçu lors de l’inscription.', 'identifier');
      return;
    }
    if (!/^[0-9a-f]{128}$/i.test(body.signature)) {
      badRequest(res, 'invalid_signature', 'Utilisez la signature hexadécimale de 128 caractères.', 'signature');
      return;
    }
    await forward(req, res, '/biometric-verification', body);
  });

  router.post('/credit-risk-assessment', async (req: Request, res: Response) => {
    const body = validateCredit(req.body);
    if (!body) {
      badRequest(res, 'invalid_json', 'Envoyez un objet JSON valide.');
      return;
    }
    if (body.currency !== 'USD') {
      badRequest(res, 'invalid_currency', 'Utilisez USD.', 'currency');
      return;
    }
    if (typeof body.loan_amount !== 'number' || !Number.isFinite(body.loan_amount) || body.loan_amount <= 0) {
      badRequest(res, 'invalid_number', 'loan_amount doit être un nombre positif et fini.', 'loan_amount');
      return;
    }
    if (typeof body.annual_income !== 'number' || !Number.isFinite(body.annual_income) || body.annual_income <= 0) {
      badRequest(res, 'invalid_number', 'annual_income doit être un nombre positif et fini.', 'annual_income');
      return;
    }
    if ('loan_type' in body) {
      badRequest(res, 'unsupported_loan_type', 'Omettez loan_type.', 'loan_type');
      return;
    }
    if ('q011' in body || 'q012' in body) {
      badRequest(res, 'invalid_question_ids', 'q011 et q012 sont calculés automatiquement.');
      return;
    }
    const answersError = validateAnswers(body.answers);
    if (answersError) {
      badRequest(res, answersError.code, answersError.message, 'answers');
      return;
    }

    await forward(req, res, '/credit-risk-assessment', {
      currency: 'USD',
      loan_amount: body.loan_amount,
      annual_income: body.annual_income,
      answers: body.answers,
    });
  });

  router.use((error: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    if (error instanceof SyntaxError) {
      badRequest(res, 'invalid_json', 'Le corps de la requête n’est pas un JSON valide.');
      return;
    }
    res.status(400).json({ error: 'invalid_request', message: 'Requête invalide.' });
  });

  return router;
}