// Comandos que Telegram muestra en el menú del bot. Sin dependencias, para usarlo desde los scripts.
const COMMANDS = [
    ['saldo', 'Saldos de tus cuentas'],
    ['periodo', 'Cómo va el periodo por sueldo'],
    ['presupuesto', 'Avance de tus presupuestos'],
    ['ultimos', 'Últimos movimientos'],
    ['pendientes', 'Por revisar y recurrentes sin pagar'],
    ['pague', 'Registrar el pago de un recurrente'],
    ['resumen', 'Resumen del periodo, metas y deudas'],
    ['metas', 'Avance de tus metas de ahorro'],
    ['aporte', 'Anotar un aporte a una meta'],
    ['tarjetas', 'Estado de cuenta y pago de tarjetas'],
    ['deben', 'Lo que te deben por gastos compartidos'],
    ['ayuda', 'Qué puedo hacer'],
];

const publishCommands = (telegram) => telegram.setMyCommands(
    COMMANDS.map(([command, description]) => ({ command, description })));

module.exports = { COMMANDS, publishCommands };
