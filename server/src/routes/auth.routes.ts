import { Router } from 'express';
import * as authController from '../controllers/auth.controller';
import { config } from '../config';
import { createRateLimiter, emailKeyGenerator } from '../middleware/rateLimiter';
import { requireAuth } from '../middleware/requireAuth';
import { validate } from '../middleware/validate';
import { AuthorizationError } from '../utils/errors';
import { loginSchema, registerSchema } from '../validators/auth.validators';

export const authRouter = Router();

const { windowSeconds, registerMaxPerIp, loginMaxPerIp, loginMaxPerEmail, refreshMaxPerIp } =
  config.auth.rateLimit;

const registerLimiter = createRateLimiter({
  windowSeconds,
  max: registerMaxPerIp,
  keyPrefix: 'rl:register:ip',
});

// Stacking an IP-keyed and an email-keyed limiter is deliberate: varying
// only one identifier (rotating IPs against one target email, or trying
// many emails from one IP) still hits the other limiter.
const loginIpLimiter = createRateLimiter({
  windowSeconds,
  max: loginMaxPerIp,
  keyPrefix: 'rl:login:ip',
});
const loginEmailLimiter = createRateLimiter({
  windowSeconds,
  max: loginMaxPerEmail,
  keyPrefix: 'rl:login:email',
  keyGenerator: emailKeyGenerator,
});

const refreshLimiter = createRateLimiter({
  windowSeconds,
  max: refreshMaxPerIp,
  keyPrefix: 'rl:refresh:ip',
});

authRouter.post(
  '/register',
  registerLimiter,
  (_req, _res, next) => {
    if (config.auth.publicRegistrationEnabled === false) {
      return next(
        new AuthorizationError('Public registration is disabled. Contact the administrator.'),
      );
    }
    next();
  },
  validate(registerSchema),
  authController.register,
);
authRouter.post(
  '/login',
  loginIpLimiter,
  loginEmailLimiter,
  validate(loginSchema),
  authController.login,
);
authRouter.post('/refresh', refreshLimiter, authController.refresh);
// Not rate-limited: spamming logout has no meaningful attack value, and
// it's not in the brief's rate-limited-endpoints list.
authRouter.post('/logout', authController.logout);
authRouter.get('/me', requireAuth, authController.me);
