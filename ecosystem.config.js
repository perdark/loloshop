// LoloShop — PM2 process config
// Build frontend first:  cd frontend && npm run build
// Start both:            pm2 start ecosystem.config.js
// Save + boot on reboot: pm2 save && pm2 startup
//
// ⚠️ TZ IS SET PER PROCESS, NOT ON THE HOST — deliberately, and it must stay that way.
// The shop is in Iraq and every date the business cares about is Baghdad-local: the ممثل
// deadline («آخر موعد»), the بصمة attendance window, and the assistant's daily USD budget
// reset all read server-local time. The old 2 GB box had `timedatectl` set to Asia/Baghdad,
// so this was invisible there. Since 2026-08-16 LoloShop shares a box with another project
// whose host timezone is Europe/Berlin (+02); changing the HOST timezone to fix LoloShop
// would silently move that project's clock by an hour instead. Setting TZ in each app's env
// is the surgical version — PM2 exports it before the process spawns, which is what Node
// needs (assigning process.env.TZ after startup is not reliably picked up).
const TZ = 'Asia/Baghdad';

module.exports = {
  apps: [
    {
      name: 'loloshop-api',
      cwd: './backend',
      script: 'server.js',
      env: {
        NODE_ENV: 'production',
        PORT: 4000,
        TZ,
      },
      // 300M restart-looped under load, and 800M did it again on 2026-12-25 (973 MB) and
      // 2026-12-26 (881 MB → outage, see lib/gracefulShutdown.js). A 45 s local load test
      // showed no leak: after a forced GC the live heap is ~55 MB, but the process keeps the
      // ~600 MB it once needed for the big queue reads. On 5.7k pieces it levels off at
      // 600–690 MB and prod holds more, so 800M sat inside normal use. (A slow leak over days
      // is not ruled out: watch `pm2 ls`.) The box has 8 GB shared with other projects — do not raise it blindly.
      max_memory_restart: '1500M',
      // PM2's default is 1.6 s, then SIGKILL. Must stay ABOVE HARD_CAP_MS (5 s).
      kill_timeout: 8000,
    },
    {
      name: 'loloshop-web',
      cwd: './frontend',
      script: 'npm',
      args: 'start',
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
        TZ,
      },
      max_memory_restart: '1G',
    },
    {
      // pg-boss consumer: server-side calligraphy generation (close the browser,
      // plates keep generating). Jobs persist in Postgres if this process is down.
      name: 'loloshop-worker',
      cwd: './backend',
      script: 'worker.js',
      env: {
        NODE_ENV: 'production',
        TZ,
      },
      max_memory_restart: '500M', // sharp cropping spikes
    },
  ],
};
