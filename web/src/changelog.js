// Novedades del panel y del bot, de la más reciente a la más antigua.
// Al publicar cambios: agrega una entrada arriba y sube "version" en el package.json raíz a la misma versión.
// Las pruebas fallan si no coinciden. Usa 2.x.0 para funciones nuevas y 2.x.y para arreglos.
export const CHANGELOG = [
  {
    version: '2.22.0',
    date: '2027-01-01',
    items: [
      'Las tablas se ordenan tocando el título de una columna: de menor a mayor, de mayor a menor y de vuelta al orden original.',
      'En el teléfono, las listas tienen un selector «Ordenar».',
    ],
  },
  {
    version: '2.21.1',
    date: '2027-01-01',
    items: [
      'En computadora, la tarjeta de detalles de una cuenta se muestra a lo ancho.',
      'Las tarjetas de cuentas ya no aparecen todas resaltadas.',
    ],
  },
  {
    version: '2.21.0',
    date: '2027-01-01',
    items: [
      'Al volver a una sección, los datos aparecen al instante y se actualizan por detrás.',
      'Inicio y las consultas más usadas hacen menos esperas en el servidor.',
    ],
  },
  {
    version: '2.20.0',
    date: '2027-01-01',
    items: [
      'Flechas junto al selector de periodo y de mes para retroceder o avanzar con un clic.',
      'Corregido: en el detalle de un presupuesto, el gráfico contaba las otras categorías de los gastos divididos.',
    ],
  },
  {
    version: '2.19.0',
    date: '2027-01-01',
    items: [
      'Cada presupuesto tiene su propia vista (botón «Ver movimientos»): resumen, gasto por día y la lista de lo que suma.',
      'El detalle de una cuenta muestra sus datos y acciones, el gasto por día, el gasto por categoría y sus movimientos.',
      'Las listas de movimientos se ordenan por el momento en que los registraste, lo último arriba. La fecha del gasto sigue decidiendo en qué mes o periodo aparece.',
    ],
  },
  {
    version: '2.18.0',
    date: '2027-01-01',
    items: [
      'Los movimientos de una cuenta se abren en su propia vista, con un botón para volver a Cuentas.',
      'Préstamos: el botón «Fecha» permite aplazar el próximo pago o cambiar el día de pago.',
      'Las listas ordenan por día y, dentro del mismo día, por lo último que registraste (también Revisión y el calendario de Inicio).',
    ],
  },
  {
    version: '2.17.0',
    date: '2027-01-01',
    items: [
      '«Ya pagué» y «Registrar pago» ahora te dejan elegir un movimiento que ya registraste, para marcar el cobro como pagado sin duplicarlo.',
      'Al escribir en un movimiento el mismo nombre de un recurrente, se marca solo como su pago.',
    ],
  },
  {
    version: '2.16.2',
    date: '2026-12-27',
    items: [
      'Movimientos: los botones de acción quedan siempre visibles a la derecha, aunque la tabla no quepa en la pantalla.',
    ],
  },
  {
    version: '2.16.1',
    date: '2026-12-27',
    items: [
      'Inicio: casilla «Restar deuda de tarjetas», apagada por defecto. Márcala para que el dinero libre descuente lo que debes en tus tarjetas.',
    ],
  },
  {
    version: '2.16.0',
    date: '2026-12-27',
    items: [
      'Inicio: el termómetro diario parte del dinero que tienes. Libre en tus cuentas = efectivo, bancos y billeteras menos toda la deuda de tarjetas y los pagos pendientes. Si te pasas hoy, muestra cuánto baja lo de mañana.',
      'Nuevo «Hoy por presupuesto»: cuánto puedes gastar hoy en alimentación, transporte y los demás.',
    ],
  },
  {
    version: '2.15.1',
    date: '2026-12-27',
    items: [
      'Fuera de presupuesto: un gasto dividido suma cada parte en su propia categoría, en vez de mostrar las categorías juntas.',
    ],
  },
  {
    version: '2.15.0',
    date: '2026-12-27',
    items: [
      'Movimientos: en el filtro de categorías, «Fuera de presupuesto» muestra los gastos que no entraron en ningún presupuesto ni recurrente de su periodo, con un resumen por categoría para decidir si fueron algo extra o merecen su propio presupuesto.',
    ],
  },
  {
    version: '2.14.1',
    date: '2026-12-20',
    items: [
      'Tarjetas: los movimientos históricos ya no alteran lo que hay que pagar del estado de cuenta.',
      'Presupuestos y el bot muestran el mismo «Disponible» que Inicio: también descuentan lo gastado en categorías sin presupuesto.',
      'Al crear un préstamo, la fecha indica claramente que es el día en que se recibió o entregó el dinero.',
    ],
  },
  {
    version: '2.14.0',
    date: '2026-12-14',
    items: [
      'Préstamos: en Cuentas, «Nuevo préstamo» registra lo que te prestaron o lo que prestaste, con cuotas y día de pago opcionales. Verás cuánto falta y la próxima cuota.',
      'Cada pago de un préstamo baja la deuda sin contar como gasto; solo los intereses van como gasto (o como ingreso, si tú prestaste). No afecta tus presupuestos.',
    ],
  },
  {
    version: '2.13.0',
    date: '2026-12-14',
    items: [
      'Un gasto se puede dividir entre varias personas: se reparte en partes iguales contigo y puedes cambiar cuánto debe cada una. Cada persona te devuelve por separado desde Revisión o con /deben.',
      'En Telegram, al compartir un gasto puedes escribir varias personas: «Ana, Luis» (partes iguales) o «Ana 25, Luis 30».',
    ],
  },
  {
    version: '2.12.3',
    date: '2026-12-13',
    items: [
      'Arreglo: el «Disponible» de Inicio ahora descuenta todo lo que gastas, también en categorías sin presupuesto.',
      'Arreglo: «Puedes gastar hoy» deja aparte los pagos fijos que aún faltan (alquiler, servicios…) y ya no sube el día que pagas uno.',
    ],
  },
  {
    version: '2.12.2',
    date: '2026-12-09',
    items: [
      'Los selectores de cuentas (filtros de Movimientos, Recurrentes, Metas, Revisión y transferencias) muestran la moneda junto al nombre, para distinguir cuentas que se llaman igual.',
    ],
  },
  {
    version: '2.12.1',
    date: '2026-12-09',
    items: [
      'Arreglo: al crear una tarjeta ya no es obligatorio escribir la línea de crédito. Déjala vacía si la tarjeta usa la línea de otra y elígela después con «Línea».',
    ],
  },
  {
    version: '2.12.0',
    date: '2026-12-09',
    items: [
      'Una tarjeta en dólares puede usar la línea de crédito de tu tarjeta en soles (como la iO). Lo que debes en dólares se convierte con el tipo de cambio del día y se descuenta del disponible. Configúralo con «Línea» en la tarjeta en dólares.',
    ],
  },
  {
    version: '2.11.0',
    date: '2026-12-09',
    items: [
      'Estado de cuenta acepta el PDF de la tarjeta iO, también con contraseña. Antes de mostrarte nada comprueba que los movimientos sumen lo mismo que los subtotales del banco, y agrega los intereses y el seguro del mes.',
    ],
  },
  {
    version: '2.10.0',
    date: '2026-12-09',
    items: [
      'En Estado de cuenta puedes subir estados de cuenta pasados como historial: sus movimientos aparecen en Movimientos, Comparativas y Resumen, pero no cambian tus saldos, presupuestos ni Inicio.',
    ],
  },
  {
    version: '2.9.0',
    date: '2026-12-09',
    items: [
      'En Cuentas, «Editar» (antes «Renombrar») también cambia los últimos 4 dígitos y los medios de pago, sin tener que crear la cuenta de nuevo.',
    ],
  },
  {
    version: '2.8.0',
    date: '2026-12-09',
    items: [
      'El gráfico de gastos por día oculta los pagos recurrentes (alquiler, servicios…) para que veas tu gasto del día a día. Desmarca «Sin pagos recurrentes» para ver el total.',
    ],
  },
  {
    version: '2.7.0',
    date: '2026-12-08',
    items: [
      'Inicio tiene un gráfico de barras con lo que gastaste cada día. Puedes ver todas las categorías juntas o una sola; toca una barra para ver el detalle del día.',
      'Arreglo: en el celular, la versión ya no aparece apretada en la barra inferior; está en el menú «Más».',
    ],
  },
  {
    version: '2.6.0',
    date: '2026-12-07',
    items: [
      'Nueva sección «Novedades»: toca la versión para ver qué cambió. Un punto amarillo avisa cuando hay algo nuevo.',
    ],
  },
  {
    version: '2.5.0',
    date: '2026-12-07',
    items: [
      'Aviso de subida de precios: al registrar un comprobante, el bot y el panel te dicen qué productos cuestan más que la última vez que los compraste.',
    ],
  },
  {
    version: '2.4.0',
    date: '2026-12-06',
    items: [
      'Puedes cambiar el nombre de tus cuentas con el botón «Renombrar».',
      'Los botones de las tarjetas de crédito ya no se superponen.',
    ],
  },
  {
    version: '2.3.1',
    date: '2026-12-06',
    items: [
      'Arreglo: el visor de comprobantes se quedaba en negro al abrirlo.',
      'Días del calendario más claros, montos negativos en rojo y selector de archivos oscuro.',
    ],
  },
  {
    version: '2.3.0',
    date: '2026-12-06',
    items: [
      'Comparativas muestra lo que leíste de tus comprobantes: productos que más compras, formas de pago y en qué tienda está más barato cada producto.',
    ],
  },
  {
    version: '2.2.0',
    date: '2026-12-06',
    items: [
      'Nuevo diseño oscuro con acento amarillo.',
      'La versión de la app se ve en el menú.',
      'Las casillas de selección ya no se superponen.',
    ],
  },
  {
    version: '2.1.0',
    date: '2026-12-06',
    items: [
      'Inicio: gasto diario fijo, proyección del mes con recurrentes y ritmo de gasto, y al tocar un día del calendario se filtran sus movimientos.',
      'Puedes subir la foto de un comprobante desde el panel, y compartirla desde el iPhone con un atajo.',
      'Se guarda todo lo que la IA leyó del comprobante y el comercio aparece en su propia columna.',
    ],
  },
  {
    version: '2.0.0',
    date: '2026-12-04',
    items: [
      'Importar estados de cuenta del banco (CSV y Excel), incluidas las transferencias entre tus cuentas.',
      'Gastos compartidos: en los presupuestos cuenta solo tu parte.',
    ],
  },
];

export const LATEST = CHANGELOG[0].version;
