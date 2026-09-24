import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import { generateOpenApiDocument } from '../openapi/registry';

export const docsRouter = Router();

const openApiDocument = generateOpenApiDocument();

docsRouter.get('/openapi.json', (_req, res) => {
  res.status(200).json(openApiDocument);
});

// Public, no auth: this describes endpoint shape/validation rules, not
// secrets — the same tradeoff most public API providers make. Revisit if
// that changes (e.g. internal-only fields get added to the spec later).
docsRouter.use('/', swaggerUi.serve, swaggerUi.setup(openApiDocument));
