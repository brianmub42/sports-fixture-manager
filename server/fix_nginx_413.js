import { Client } from 'ssh2';

const conn = new Client();
conn.on('ready', () => {
  console.log('Connected to VPS.');
  conn.exec(`
    echo "=== NGINX SITES-ENABLED FILES ==="
    ls -la /etc/nginx/sites-enabled/

    echo "=== CHECKING FOR FIXTUREGRID / SPORTS CONFIG ==="
    grep -rn "sports-fixture-manager" /etc/nginx/
    grep -rn "3010" /etc/nginx/
    grep -rn "fixturegrid" /etc/nginx/
  `, (err, stream) => {
    if (err) throw err;
    stream.on('data', d => process.stdout.write(d.toString()));
    stream.stderr.on('data', d => process.stderr.write(d.toString()));
    stream.on('close', () => conn.end());
  });
}).on('error', err => {
  console.error('SSH Error:', err);
}).connect({
  host: '212.90.121.97',
  port: 22,
  username: 'root',
  password: 'Somepass2026',
  readyTimeout: 60000,
  keepaliveInterval: 10000
});

