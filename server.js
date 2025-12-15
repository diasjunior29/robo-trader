const ccxt = require('ccxt');
const { EMA, RSI, BollingerBands } = require('technicalindicators');
const express = require('express');
const cors = require('cors');
const path = require('path'); // Necessário para servir o site na nuvem
const { GoogleGenerativeAI } = require("@google/generative-ai");

const app = express();
app.use(cors());
app.use(express.json());

// =========================================================
// 🌐 CONFIGURAÇÃO DE SERVIDOR (CLOUD)
// =========================================================

// Serve os arquivos da pasta 'public' (onde está seu index.html)
app.use(express.static('public'));

// Pega a chave do ambiente (Render) ou usa uma local de fallback
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);

// =========================================================
// ⚙️ ESTRATÉGIA & RISCO
// =========================================================
const SALDO_INICIAL = 1000; 
const MAX_POSICOES = 30;      
const TOP_PARES_VOLUME = 200;

let ALAVANCAGEM_GLOBAL = 5;

const STRATEGIES = {
    SWING: { nome: "Swing Trend", tf: '4h', risk: 0.10, target: 0.06, stop: 0.02 },
    // Scalp validado com EMA200
    SCALP: { nome: "Scalp Bollinger", tf: '15m', risk: 0.10, target: 0.02, stop: 0.015 }, 
    PUMP: { nome: "Volatility Hunter", tf: '5m', risk: 0.10, target: 0.05, stop: 0.02 }
};

// =========================================================
// 💾 ESTADO (MEMÓRIA RAM)
// =========================================================
let carteira = {
    saldo: SALDO_INICIAL,
    posicoes: [],
    historicoTrades: []
};

let logScanner = "Inicializando sistemas na nuvem...";

// Configuração Binance com Timeout alto para evitar erros de rede
const binance = new ccxt.binance({
    options: { defaultType: 'future' },
    enableRateLimit: true,
    timeout: 40000 
});

// =========================================================
// 🛡️ SCANNER HÍBRIDO (COM SUPER LISTA DE 150 PARES)
// =========================================================
async function obterMelhoresPares() {
    // Tenta rotação de IPs para buscar a lista dinâmica
    const endpoints = [
        'https://fapi.binance.com', 
        'https://fapi1.binance.com', 
        'https://fapi2.binance.com', 
        'https://fapi3.binance.com'
    ];

    for (const baseUrl of endpoints) {
        try {
            const infoRes = await fetch(`${baseUrl}/fapi/v1/exchangeInfo`, { signal: AbortSignal.timeout(5000) });
            if (!infoRes.ok) throw new Error("Status " + infoRes.status);
            const info = await infoRes.json();

            const moedasAtivas = new Set(
                info.symbols
                    .filter(s => s.status === 'TRADING' && s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT')
                    .map(s => s.symbol)
            );

            const tickerRes = await fetch(`${baseUrl}/fapi/v1/ticker/24hr`, { signal: AbortSignal.timeout(5000) });
            if (!tickerRes.ok) throw new Error("Status " + tickerRes.status);
            const tickers = await tickerRes.json();

            const paresOrdenados = tickers
                .filter(t => moedasAtivas.has(t.symbol))
                .sort((a, b) => parseFloat(b.quoteVolume) - parseFloat(a.quoteVolume));

            return paresOrdenados.slice(0, TOP_PARES_VOLUME).map(t => t.symbol.replace(/USDT$/, '/USDT'));

        } catch (e) {
            // Falhou neste IP, tenta o próximo...
        }
    }

    console.error("❌ CLOUD BLOCK: Usando SUPER LISTA DE 150 PARES.");
    
    // --- FALLBACK: TOP 150 PARES MAIS RELEVANTES DA BINANCE FUTURES ---
    return [
        // GIGANTES & L1
        'BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'BNB/USDT', 'XRP/USDT', 'DOGE/USDT', 'ADA/USDT', 'AVAX/USDT', 'TRX/USDT', 'LINK/USDT',
        'DOT/USDT', 'MATIC/USDT', 'LTC/USDT', 'BCH/USDT', 'NEAR/USDT', 'UNI/USDT', 'APT/USDT', 'SUI/USDT', 'ETC/USDT', 'FIL/USDT',
        'ATOM/USDT', 'ARB/USDT', 'OP/USDT', 'INJ/USDT', 'RNDR/USDT', 'FET/USDT', 'GRT/USDT', 'IMX/USDT', 'STX/USDT', 'KAS/USDT',
        
        // MEMES (Alta Volatilidade = Bom para Robô)
        'PEPE/USDT', 'SHIB/USDT', 'WIF/USDT', 'FLOKI/USDT', 'BONK/USDT', 'BOME/USDT', 'MEME/USDT', 'PEOPLE/USDT', 'DOGS/USDT', 'TURBO/USDT',
        '1000SATS/USDT', 'ORDI/USDT', '1000RATS/USDT', 'NOT/USDT', 'MEW/USDT', 'BRETT/USDT', 'POPCAT/USDT', 'MYRO/USDT',
        
        // DEFI & DEX
        'AAVE/USDT', 'MKR/USDT', 'SNX/USDT', 'CRV/USDT', 'COMP/USDT', 'DYDX/USDT', 'LDO/USDT', 'JUP/USDT', 'ENA/USDT', 'PENDLE/USDT',
        'GMX/USDT', 'CAKE/USDT', 'RUNE/USDT', 'FXS/USDT', 'ENS/USDT', '1INCH/USDT', 'CVX/USDT', 'YFI/USDT', 'BAL/USDT', 'SUSHI/USDT',
        
        // AI & DATA
        'WLD/USDT', 'AR/USDT', 'ARKM/USDT', 'AI/USDT', 'NFP/USDT', 'OCEAN/USDT', 'AGIX/USDT', 'NMR/USDT', 'IQ/USDT', 'PHB/USDT',
        
        // GAMING & METAVERSE
        'AXS/USDT', 'SAND/USDT', 'MANA/USDT', 'GALA/USDT', 'ENJ/USDT', 'ILV/USDT', 'PIXEL/USDT', 'PORTAL/USDT', 'XAI/USDT', 'GMT/USDT',
        'YGG/USDT', 'APE/USDT', 'ALICE/USDT', 'MAGIC/USDT', 'HIGH/USDT', 'BNX/USDT', 'DAR/USDT', 'SLP/USDT',
        
        // CAMADA 2 & INFRA
        'TIA/USDT', 'SEI/USDT', 'STRK/USDT', 'ZK/USDT', 'BLAST/USDT', 'MANTA/USDT', 'ALT/USDT', 'DYM/USDT', 'ZRO/USDT', 'IO/USDT',
        'PYTH/USDT', 'ONDO/USDT', 'CELO/USDT', 'ROSE/USDT', 'IOTX/USDT', 'SKL/USDT', 'ZIL/USDT', 'HBAR/USDT', 'ALGO/USDT', 'EGLD/USDT',
        
        // CLÁSSICOS & MID CAPS
        'EOS/USDT', 'NEO/USDT', 'IOTA/USDT', 'ZEC/USDT', 'DASH/USDT', 'XTZ/USDT', 'XLM/USDT', 'VET/USDT', 'THETA/USDT', 'CHZ/USDT',
        'KAVA/USDT', 'MINA/USDT', 'FLOW/USDT', 'QNT/USDT', 'KLAY/USDT', 'CFX/USDT', 'MASK/USDT', 'ACH/USDT', 'ID/USDT', 'GLM/USDT',
        'LPT/USDT', 'ANKR/USDT', 'BAT/USDT', 'QTUM/USDT', 'RVN/USDT', 'HOT/USDT', 'ONE/USDT', 'KSM/USDT', 'GLMR/USDT', 'MOVR/USDT',
        'SCRT/USDT', 'BAND/USDT', 'LINA/USDT', 'BEL/USDT', 'ARPA/USDT', 'CTK/USDT', 'DENT/USDT', 'KEY/USDT', 'HIFI/USDT', 'TRB/USDT'
    ];
}

// =========================================================
// 🧠 CONSULTOR IA
// =========================================================
async function consultarGemini() {
    try {
        if(carteira.historicoTrades.length < 3) return "<h3>⏳ Dados Insuficientes</h3><p>O robô precisa fechar pelo menos 3 trades para gerar estatísticas.</p>";

        const model = genAI.getGenerativeModel({ model: "gemini-pro"});
        const dadosParaIA = JSON.stringify(carteira.historicoTrades.slice(-30));
        const configAtual = JSON.stringify(STRATEGIES);

        const prompt = `
        Aja como um Trader Quantitativo Sênior.
        Analise este JSON de histórico: ${dadosParaIA}
        Configuração Atual: ${configAtual}
        Alavancagem: ${ALAVANCAGEM_GLOBAL}x
        
        Gere um relatório HTML curto e direto (sem markdown) contendo:
        1. <h3>Diagnóstico:</h3> Lucro/Prejuízo e Win Rate atual.
        2. <h3>Análise de Erros:</h3> Padrões nos trades perdedores (ex: stop curto?).
        3. <h3>Ação Imediata:</h3> O que devo ajustar nas configurações?
        `;

        const result = await model.generateContent(prompt);
        return (await result.response).text();

    } catch (e) {
        console.error("Erro AI:", e);
        return "<h3>❌ Erro de Conexão IA</h3><p>Verifique se a chave da API (GEMINI_API_KEY) está configurada corretamente nas variáveis de ambiente do Render.</p>";
    }
}

// =========================================================
// 📊 ANÁLISE TÉCNICA
// =========================================================
async function analisarPar(symbol) {
    try {
        const [candles4h, candles15m, candles5m] = await Promise.all([
            binance.fetchOHLCV(symbol, '4h', undefined, 100),
            binance.fetchOHLCV(symbol, '15m', undefined, 250), // Garante dados para EMA200
            binance.fetchOHLCV(symbol, '5m', undefined, 50)
        ]);

        if (!candles4h.length || candles15m.length < 200) return null;

        const c4h = candles4h.map(c => c[4]);
        const c15m = candles15m.map(c => c[4]);
        const volumes5m = candles5m.map(c => c[5]);
        const closes5m = candles5m.map(c => c[4]);
        const precoAtual = closes5m[closes5m.length - 1];

        return { symbol, precoAtual, c4h, c15m, closes5m, volumes5m };
    } catch (e) {
        return null;
    }
}

// --- LOGICA ESTRATÉGIAS ---
function estrategiaSwing(dados) {
    const ema200 = EMA.calculate({ period: 200, values: dados.c4h });
    const lastEma = ema200[ema200.length - 1];
    if (dados.precoAtual > lastEma * 1.01) return 'LONG';
    if (dados.precoAtual < lastEma * 0.99) return 'SHORT';
    return null;
}

function estrategiaScalp(dados) {
    const bb = BollingerBands.calculate({ period: 20, stdDev: 2, values: dados.c15m });
    const rsi = RSI.calculate({ period: 14, values: dados.c15m });
    const ema200 = EMA.calculate({ period: 200, values: dados.c15m });

    const lastBB = bb[bb.length - 1];
    const lastRSI = rsi[rsi.length - 1];
    const lastEMA = ema200[ema200.length - 1];

    if (!lastBB || !lastEMA) return null;

    // Filtro de Tendência aplicado:
    if (dados.precoAtual <= lastBB.lower && lastRSI < 35 && dados.precoAtual > lastEMA) return 'LONG';
    if (dados.precoAtual >= lastBB.upper && lastRSI > 65 && dados.precoAtual < lastEMA) return 'SHORT';
    
    return null;
}

function estrategiaVolatilidade(dados) {
    const volumes = dados.volumes5m;
    const atualVol = volumes[volumes.length - 1];
    const mediaVol = volumes.slice(volumes.length - 21, volumes.length - 1).reduce((a, b) => a + b, 0) / 20;
    if (atualVol > mediaVol * 3) {
        const open = dados.closes5m[dados.closes5m.length - 2];
        const close = dados.precoAtual;
        if (close > open) return 'LONG';
        if (close < open) return 'SHORT';
    }
    return null;
}

// =========================================================
// 🔄 CICLO PRINCIPAL
// =========================================================
async function cicloScanner() {
    logScanner = "Escaneando Mercado...";
    
    // Obtém lista
    const pares = await obterMelhoresPares();
    console.log(`\n📋 Analisando Top ${pares.length}: [ ${pares[0]} ... ]`); 
    logScanner = `Monitorando ${pares.length} ativos...`;

    // 1. Gerenciar Posições
    for (let i = carteira.posicoes.length - 1; i >= 0; i--) {
        const pos = carteira.posicoes[i];
        try {
            const tick = await binance.fetchTicker(pos.symbol);
            verificarSaida(pos, tick.last, i);
        } catch (e) {
            console.log(`Erro ao atualizar ${pos.symbol}`);
        }
    }

    // 2. Buscar Entradas
    if (carteira.posicoes.length < MAX_POSICOES) {
        for (const par of pares) {
            if (carteira.posicoes.length >= MAX_POSICOES) break;
            if (carteira.posicoes.find(p => p.symbol === par)) continue;

            const dados = await analisarPar(par);
            if (!dados) continue;

            let sinal = null;
            let setup = null;

            if (sinal = estrategiaVolatilidade(dados)) setup = STRATEGIES.PUMP;
            else if (sinal = estrategiaScalp(dados)) setup = STRATEGIES.SCALP;
            else if (sinal = estrategiaSwing(dados)) setup = STRATEGIES.SWING;

            // HACK DE TESTE (Descomente para testar no cloud se quiser)
            // sinal = 'LONG'; setup = STRATEGIES.SCALP; 

            if (sinal && setup) {
                abrirPosicao(par, sinal, setup, dados.precoAtual, dados);
                await new Promise(r => setTimeout(r, 200)); // Delay suave
            }
        }
    }
    logScanner = "Aguardando próximo ciclo...";
}

// =========================================================
// 🛠️ GESTÃO DE ORDENS
// =========================================================
function abrirPosicao(symbol, tipo, config, preco, dadosCompletos) {
    // 1. Calcular Saldo Disponível (Saldo Total - Margem Travada)
    let margemTravada = 0;
    carteira.posicoes.forEach(p => margemTravada += p.margem);
    let saldoDisponivel = carteira.saldo - margemTravada;

    if (saldoDisponivel < 10) return; // Sem saldo

    const stopDist = preco * config.stop;
    const targetDist = preco * config.target;
    const stopLoss = tipo === 'LONG' ? preco - stopDist : preco + stopDist;
    const takeProfit = tipo === 'LONG' ? preco + targetDist : preco - targetDist;
    
    // 2. Gestão de Banca Dinâmica
    const margemUsada = saldoDisponivel * config.risk;
    const tamanhoPosicao = margemUsada * ALAVANCAGEM_GLOBAL;
    const quantidade = tamanhoPosicao / preco;

    let history = dadosCompletos.closes5m ? dadosCompletos.closes5m.slice(-20) : [preco, preco];

    carteira.posicoes.push({
        symbol, tipo, estrategia: config.nome,
        entrada: preco, quantidade, margem: margemUsada,
        alavancagem: ALAVANCAGEM_GLOBAL,
        stopLoss, takeProfit, 
        horario: new Date().toLocaleTimeString(),
        pnl: 0, history: history
    });
    
    console.log(`🚀 [${config.nome}] ${tipo} ${ALAVANCAGEM_GLOBAL}x em ${symbol}`);
}

function verificarSaida(pos, precoAtual, index) {
    pos.history.push(precoAtual);
    if(pos.history.length > 30) pos.history.shift();

    let pnl = (pos.tipo === 'LONG') 
        ? (precoAtual - pos.entrada) * pos.quantidade
        : (pos.entrada - precoAtual) * pos.quantidade;
    pos.pnl = pnl;

    const roi = (pnl / pos.margem) * 100;

    let fechar = false;
    let motivo = "";

    if (pos.tipo === 'LONG') {
        if (precoAtual <= pos.stopLoss) { fechar = true; motivo = "STOP LOSS"; }
        else if (precoAtual >= pos.takeProfit) { fechar = true; motivo = "TAKE PROFIT"; }
    } else {
        if (precoAtual >= pos.stopLoss) { fechar = true; motivo = "STOP LOSS"; }
        else if (precoAtual <= pos.takeProfit) { fechar = true; motivo = "TAKE PROFIT"; }
    }

    if (fechar) {
        carteira.saldo += pnl;
        carteira.historicoTrades.push({
            symbol: pos.symbol, estrategia: pos.estrategia, tipo: pos.tipo,
            lucro: pnl.toFixed(2), roi: roi.toFixed(2), 
            alavancagem: pos.alavancagem, motivo: motivo,
            entradaTime: pos.horario, saidaTime: new Date().toLocaleTimeString()
        });
        carteira.posicoes.splice(index, 1);
        console.log(`🏁 FIM ${pos.symbol}: ${motivo} ($${pnl.toFixed(2)})`);
    }
}

// =========================================================
// 🌐 API ROUTES
// =========================================================

// Rota Principal: Serve o Frontend
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Dados para o Frontend
app.get('/status', (req, res) => res.json({ 
    carteira, scanner: logScanner, config: { alavancagem: ALAVANCAGEM_GLOBAL } 
}));

// Configurar Alavancagem
app.post('/config/alavancagem', (req, res) => {
    const nova = parseInt(req.body.valor);
    if(nova >= 1 && nova <= 125) {
        ALAVANCAGEM_GLOBAL = nova;
        res.json({ success: true, nova: ALAVANCAGEM_GLOBAL });
    } else { res.status(400).json({ error: "Inválido" }); }
});

// Consultar IA
app.get('/analise-ia', async (req, res) => {
    console.log("🧠 IA Solicitada...");
    const analise = await consultarGemini();
    res.json({ analise });
});

// Iniciar Loop
setInterval(cicloScanner, 10000);

// Iniciar Servidor (Porta dinâmica para Render)
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => console.log(`🔥 SERVER CLOUD ONLINE NA PORTA ${PORT}`));

