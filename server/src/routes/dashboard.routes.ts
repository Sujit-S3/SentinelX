import { Router } from 'express';
import * as dashboardController from '../controllers/dashboard.controller';
import { requireAuth } from '../middleware/requireAuth';
import { requireRole } from '../middleware/requireRole';
import { validate } from '../middleware/validate';
import {
  dashboardRangeSchema,
  timelineSchema,
  topSourcesSchema,
  trendsSchema,
} from '../validators/dashboard.validators';

export const dashboardRouter = Router();

// A SOC surface, not an administrative one: all three roles read the same
// dashboard data (see docs/architecture.md's "Dashboard Aggregation &
// Metric Definitions") — requireRole lists all three explicitly rather
// than relying on bare requireAuth, matching every other read endpoint's
// authorization chain in this codebase (e.g. /api/events GET) so a
// route's authorization is always visible by reading its own middleware,
// never inferred.
dashboardRouter.use(requireAuth, requireRole('ADMIN', 'ANALYST', 'VIEWER'));

dashboardRouter.get('/summary', validate(dashboardRangeSchema), dashboardController.getSummary);
dashboardRouter.get('/trends', validate(trendsSchema), dashboardController.getTrends);
dashboardRouter.get(
  '/severity-distribution',
  validate(dashboardRangeSchema),
  dashboardController.getSeverityDistribution,
);
dashboardRouter.get('/timeline', validate(timelineSchema), dashboardController.getTimeline);
dashboardRouter.get('/top-sources', validate(topSourcesSchema), dashboardController.getTopSources);
