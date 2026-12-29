#!/usr/bin/env node
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

console.log('Iniciando configuración de VSC Mobile...');

const mcpServers = ['ruflo', 'nanolize', 'decepticon'];
for (const server of mcpServers) {
  const dir = path.join(process.cwd(), 'host', 'mcp-servers', server);
  if (!fs.existsSync(dir)) continue;

  if (fs.existsSync(path.join(dir, 'package.json'))) {
    console.log(`Instalando dependencias Node en ${server}...`);
    try {
      execSync('npm install', { cwd: dir, stdio: 'inherit' });
    } catch {
      console.warn(`No se pudo completar npm install en ${server}.`);
    }
  } else if (fs.existsSync(path.join(dir, 'index.py'))) {
    console.log(`${server} es Python: instala dependencias manualmente (ej. pip install mcp) si vas a usarlo.`);
  }
}

const authDir = path.join(process.cwd(), '.vsc-bridge');
if (!fs.existsSync(authDir)) {
  console.log('Creando directorio de autenticación...');
  fs.mkdirSync(authDir, { recursive: true });
}

console.log('Configuración finalizada.');
console.log("Para iniciar: 'npm run host'");
