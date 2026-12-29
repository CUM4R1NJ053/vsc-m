#!/usr/bin/env node
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

console.log("🚀 Iniciando configuración de VSC Mobile...");

// 1. Instalar dependencias globales de los MCP servers
const mcpServers = ['ruflo', 'nanolize', 'decepticon'];
mcpServers.forEach(server => {
    const dir = path.join(process.cwd(), 'host', 'mcp-servers', server);
    if (fs.existsSync(dir)) {
        console.log(`📦 Instalando dependencias en ${server}...`);
        try {
            execSync('npm install', { cwd: dir, stdio: 'inherit' });
        } catch (e) {
            console.log(`⚠️ Nota: ${server} puede no requerir npm o ya estar listo.`);
        }
    }
});

// 2. Verificar variables de entorno / Auth
const authDir = path.join(process.cwd(), '.vsc-bridge');
if (!fs.existsSync(authDir)) {
    console.log("🔑 Creando directorio de autenticación...");
    fs.mkdirSync(authDir);
}

console.log("✅ Configuración finalizada.");
console.log("Para iniciar: 'npm run host'");
