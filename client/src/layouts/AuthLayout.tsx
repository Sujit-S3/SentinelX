import { motion } from 'framer-motion';
import { Outlet } from 'react-router-dom';
import { AuthVisual } from '../components/AuthVisual';
import { ShieldIcon } from '../components/icons';
import { fadeInUp } from '../lib/motion';

export function AuthLayout() {
  return (
    <div className="flex min-h-svh bg-bg text-text">
      <main className="flex w-full flex-col items-center justify-center px-6 py-12 lg:w-[480px] lg:shrink-0 lg:px-12">
        <motion.div
          initial="hidden"
          animate="visible"
          variants={fadeInUp}
          className="w-full max-w-sm"
        >
          <div className="mb-8 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-on-primary">
              <ShieldIcon className="h-[18px] w-[18px]" />
            </span>
            <div>
              <p className="font-display text-lg font-semibold leading-tight">SentinelX</p>
              <p className="text-xs leading-tight text-muted">
                Security Monitoring &amp; Threat Detection
              </p>
            </div>
          </div>
          <div className="rounded-xl border border-border bg-surface p-6 shadow-sm sm:p-7">
            <Outlet />
          </div>
        </motion.div>
      </main>
      <aside className="flex-1 p-3">
        <div className="h-full w-full overflow-hidden rounded-2xl">
          <AuthVisual />
        </div>
      </aside>
    </div>
  );
}
