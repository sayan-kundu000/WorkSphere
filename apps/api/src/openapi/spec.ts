export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'WorkSphere Core Business API',
    version: '1.0.0',
    description:
      'Multi-tenant Project Management & Workflow Automation REST API with JWT refresh rotation, RBAC, tenant isolation, optimistic concurrency control, and idempotent webhooks.',
  },
  servers: [{ url: 'http://localhost:4000/api/v1', description: 'Local Development Server' }],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string', example: 'CONFLICT' },
              message: { type: 'string' },
              requestId: { type: 'string' },
            },
          },
        },
      },
      TaskPatchRequest: {
        type: 'object',
        required: ['expectedVersion'],
        properties: {
          expectedVersion: { type: 'integer', example: 1 },
          title: { type: 'string' },
          status: { type: 'string', enum: ['todo', 'in_progress', 'in_review', 'done', 'blocked'] },
          priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
        },
      },
    },
  },
  paths: {
    '/health': {
      get: { summary: 'Liveness check', responses: { '200': { description: 'Service is alive' } } },
    },
    '/ready': {
      get: { summary: 'Readiness check (PostgreSQL + Queue)', responses: { '200': { description: 'Dependencies ready' } } },
    },
    '/auth/login': {
      post: {
        summary: 'Authenticate and receive access + rotating refresh token',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              example: { email: 'owner@acme.io', password: 'WorkSphere123!' },
            },
          },
        },
        responses: { '200': { description: 'Authenticated session payload' } },
      },
    },
    '/auth/refresh': {
      post: {
        summary: 'Rotate refresh token (replay triggers family revocation)',
        responses: { '200': { description: 'New token pair' }, '401': { description: 'Replay detected or expired' } },
      },
    },
    '/projects': {
      get: {
        summary: 'List tenant-scoped projects with pagination',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Paginated project list' } },
      },
      post: {
        summary: 'Create a project (Org Owner / PM)',
        security: [{ bearerAuth: [] }],
        responses: { '201': { description: 'Project created' } },
      },
    },
    '/tasks': {
      get: { summary: 'List tenant-scoped tasks', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Task list' } } },
      post: { summary: 'Create task', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Task created' } } },
    },
    '/tasks/{taskId}': {
      patch: {
        summary: 'Update task with optimistic concurrency control (expectedVersion)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'taskId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'Task updated and version incremented' },
          '409': { description: 'Stale version conflict detected' },
        },
      },
    },
    '/integrations/webhooks/{provider}': {
      post: {
        summary: 'Receive HMAC-SHA256 signed webhook with idempotent deduplication',
        parameters: [{ name: 'provider', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '201': { description: 'Webhook processed' }, '200': { description: 'Duplicate webhook ignored' } },
      },
    },
  },
};
