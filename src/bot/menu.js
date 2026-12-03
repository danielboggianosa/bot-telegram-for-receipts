// Comandos que Telegram muestra en el menú del bot. Sin dependencias, para usarlo desde los scripts.
const COMMANDS = [
    ['saldo', 'Saldos de tus cuentas'],
    ['periodo', 'Cómo va el periodo por sueldo'],
    ['presupuesto', 'Avance de tus presupuestos'],
    ['ultimos', 'Últimos movimientos'],
    ['pendientes', 'Por revisar y recurrentes sin pagar'],
    ['pague', 'Registrar el pago de un recurrente'],
    ['ayuda', 'Qué puedo hacer'],
];

const publishCommands = (telegram) => telegram.setMyCommands(
    COMMANDS.map(([command, description]) => ({ command, description })));

module.exports = { COMMANDS, publishCommands };
