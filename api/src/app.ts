import express, { type NextFunction, type Request, type Response } from 'express';
import { authRouter } from './routes/auth.js';
import { employeesRouter } from './routes/employees.js';
import { healthRouter } from './routes/health.js';
import { payrollRouter } from './routes/payroll.js';

export function createApp() {
  const app = express();
  app.use(express.json());

  app.use(healthRouter);
  app.use(authRouter);
  app.use(employeesRouter);
  app.use(payrollRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    const status = 'status' in err ? err.status : undefined;
    if (status === 400 || status === 413 || status === 415) {
      res.status(status).json({ error: 'Invalid request body.' });
      return;
    }
    // Parser errors can include the entire login payload.
    console.error('Unhandled request error', _req.method, err.name);
    res.status(500).json({ error: 'Something went wrong.' });
  });

  return app;
}
