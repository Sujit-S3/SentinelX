import type { Request, Response } from 'express';
import * as dashboardService from '../services/dashboard.service';
import type { DashboardInterval } from '../validators/dashboard.validators';
import { asyncHandler } from '../utils/asyncHandler';

interface DateRangeQuery {
  startDate?: Date;
  endDate?: Date;
}

export const getSummary = asyncHandler(async (req: Request, res: Response) => {
  const { startDate, endDate } = req.query as unknown as DateRangeQuery;
  const summary = await dashboardService.getSummary({ startDate, endDate });
  res.status(200).json({ success: true, data: summary });
});

interface TrendsQuery extends DateRangeQuery {
  interval?: DashboardInterval;
}

export const getTrends = asyncHandler(async (req: Request, res: Response) => {
  const { startDate, endDate, interval } = req.query as unknown as TrendsQuery;
  const trends = await dashboardService.getTrends({ startDate, endDate }, interval);
  res.status(200).json({ success: true, data: trends });
});

export const getSeverityDistribution = asyncHandler(async (req: Request, res: Response) => {
  const { startDate, endDate } = req.query as unknown as DateRangeQuery;
  const distribution = await dashboardService.getSeverityDistribution({ startDate, endDate });
  res.status(200).json({ success: true, data: distribution });
});

interface LimitedRangeQuery extends DateRangeQuery {
  limit: number;
}

export const getTimeline = asyncHandler(async (req: Request, res: Response) => {
  const { startDate, endDate, limit } = req.query as unknown as LimitedRangeQuery;
  const timeline = await dashboardService.getTimeline({ startDate, endDate }, limit);
  res.status(200).json({ success: true, data: timeline });
});

export const getTopSources = asyncHandler(async (req: Request, res: Response) => {
  const { startDate, endDate, limit } = req.query as unknown as LimitedRangeQuery;
  const topSources = await dashboardService.getTopSources({ startDate, endDate }, limit);
  res.status(200).json({ success: true, data: topSources });
});
