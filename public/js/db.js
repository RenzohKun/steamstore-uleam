// ── CLOUDINARY: Subida de portadas y comprobantes ────────────────────────────
async function subirImagen(archivo, carpeta = "steamstore") {
  const formData = new FormData();
  formData.append("file", archivo);
  formData.append("upload_preset", CLOUDINARY_CONFIG.uploadPreset);
  formData.append("folder", `${CLOUDINARY_CONFIG.uploadPreset}/${carpeta}`);

  const respuesta = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CONFIG.cloudName}/image/upload`, {
    method: "POST",
    body: formData
  });
  if (!respuesta.ok) throw new Error("Error al subir imagen a Cloudinary");
  const data = await respuesta.json();
  return data.secure_url;
}

// ── PATRÓN STRATEGY: Estrategias de pago en checkout ─────────────────────────
const ESTRATEGIAS_PAGO = {
  efectivo: {
    nombre: "Efectivo / Saldo Presencial",
    async procesar() {
      return { comprobante_url: null };
    }
  },
  transferencia: {
    nombre: "Transferencia Bancaria",
    async procesar({ archivoComprobante }) {
      if (!archivoComprobante) {
        throw new Error("Debes adjuntar la captura del comprobante de transferencia.");
      }
      const url = await subirImagen(archivoComprobante, "comprobantes");
      return { comprobante_url: url };
    }
  }
};

// ── USUARIOS ─────────────────────────────────────────────────────────────────
async function crearUsuarioDB(uid, datos) {
  await db.collection("usuarios").doc(uid).set({
    nombre: datos.nombre,
    apellido: datos.apellido,
    correo: datos.correo,
    rol: datos.rol || "cliente",
    activo: true,
    created_at: firebase.firestore.FieldValue.serverTimestamp()
  });
}

async function obtenerUsuario(uid) {
  const doc = await db.collection("usuarios").doc(uid).get();
  return doc.exists ? { id: doc.id, ...doc.data() } : null;
}

async function listarUsuarios() {
  const snap = await db.collection("usuarios").get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

async function actualizarUsuarioDB(uid, campos) {
  await db.collection("usuarios").doc(uid).update(campos);
}

async function eliminarUsuarioDB(uid) {
  await db.collection("usuarios").doc(uid).delete();
}

// ── CATEGORÍAS Y ZONAS / MODALIDADES ─────────────────────────────────────────
async function listarCategorias(soloActivas = true) {
  const snap = await db.collection("categorias").get();
  let lista = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  if (soloActivas) lista = lista.filter(c => c.activo !== false);
  return lista.sort((a, b) => (a.nombre || "").localeCompare(b.nombre || ""));
}

async function guardarCategoria(id, datos) {
  if (id) {
    await db.collection("categorias").doc(id).update(datos);
  } else {
    await db.collection("categorias").add({ ...datos, activo: true });
  }
}

async function listarZonas(soloActivas = true) {
  const snap = await db.collection("zonas_delivery").get();
  let lista = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  if (soloActivas) lista = lista.filter(z => z.activo !== false);
  return lista.sort((a, b) => (a.nombre || "").localeCompare(b.nombre || ""));
}

async function guardarZona(id, datos) {
  if (id) {
    await db.collection("zonas_delivery").doc(id).update(datos);
  } else {
    await db.collection("zonas_delivery").add({ ...datos, activo: true });
  }
}

// ── PRODUCTOS Y TRANSACCIONES DE STOCK ───────────────────────────────────────
async function listarProductos(soloActivos = true) {
  const snap = await db.collection("productos").get();
  let lista = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  if (soloActivos) lista = lista.filter(p => p.activo !== false);
  return lista.sort((a, b) => (a.nombre || "").localeCompare(b.nombre || ""));
}

async function guardarProducto(id, datos) {
  const precio = Number(datos.precio);
  const stock = Number(datos.stock_actual);
  if (
    isNaN(precio) || precio < 1 || precio > 100 ||
    !Number.isInteger(stock) || stock < 1 || stock > 100
  ) {
    throw new Error("Precio y stock deben estar entre 1 y 100.");
  }

  if (id) {
    await db.collection("productos").doc(id).update(datos);
  } else {
    await db.collection("productos").add({
      ...datos,
      activo: datos.activo !== false,
      created_at: firebase.firestore.FieldValue.serverTimestamp()
    });
  }
}

async function descontarStock(productoId, cantidad, motivo, usuarioId) {
  await db.runTransaction(async (transaction) => {
    const ref = db.collection("productos").doc(productoId);
    const doc = await transaction.get(ref);
    if (!doc.exists) throw new Error("El juego/producto ya no existe.");
    const stockActual = Number(doc.data().stock_actual || 0);
    if (stockActual < cantidad) {
      throw new Error(`Stock insuficiente para "${doc.data().nombre}". Disponible: ${stockActual}`);
    }
    transaction.update(ref, { stock_actual: stockActual - cantidad });
  });

  await db.collection("movimientos_stock").add({
    producto_id: productoId,
    tipo: "salida",
    cantidad,
    motivo,
    usuario_id: usuarioId,
    created_at: firebase.firestore.FieldValue.serverTimestamp()
  });
}

async function devolverStock(productoId, cantidad, motivo, usuarioId) {
  await db.runTransaction(async (transaction) => {
    const ref = db.collection("productos").doc(productoId);
    const doc = await transaction.get(ref);
    if (!doc.exists) return;
    const stockActual = Number(doc.data().stock_actual || 0);
    transaction.update(ref, { stock_actual: stockActual + cantidad });
  });

  await db.collection("movimientos_stock").add({
    producto_id: productoId,
    tipo: "entrada",
    cantidad,
    motivo,
    usuario_id: usuarioId,
    created_at: firebase.firestore.FieldValue.serverTimestamp()
  });
}

async function descontarStockPedido(detalles, motivo, usuarioId) {
  for (const item of detalles) {
    await descontarStock(item.producto_id, item.cantidad, motivo, usuarioId);
  }
}

async function devolverStockPedido(detalles, motivo, usuarioId) {
  for (const item of detalles) {
    await devolverStock(item.producto_id, item.cantidad, motivo, usuarioId);
  }
}

// ── PEDIDOS ──────────────────────────────────────────────────────────────────
async function crearPedido(datosPedido) {
  // Descontar stock atómicamente antes de registrar el pedido
  await descontarStockPedido(datosPedido.detalles, "Compra realizada por cliente", datosPedido.cliente_id);

  const nuevoPedido = {
    ...datosPedido,
    estado: "pendiente",
    despachador_id: null,
    tiempo_estimado: null,
    historial: [
      {
        estado_nuevo: "pendiente",
        fecha: new Date().toISOString(),
        nota: "Pedido registrado en SteamStore ULEAM"
      }
    ],
    created_at: firebase.firestore.FieldValue.serverTimestamp()
  };

  const docRef = await db.collection("pedidos").add(nuevoPedido);
  return docRef.id;
}

async function listarPedidosPorCliente(clienteId) {
  const snap = await db.collection("pedidos").where("cliente_id", "==", clienteId).get();
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.historial?.[0]?.fecha || "").localeCompare(a.historial?.[0]?.fecha || ""));
}

async function listarPedidosPorDespachador(despachadorId) {
  const snap = await db.collection("pedidos").where("despachador_id", "==", despachadorId).get();
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.historial?.[0]?.fecha || "").localeCompare(a.historial?.[0]?.fecha || ""));
}

async function listarTodosPedidos() {
  const snap = await db.collection("pedidos").get();
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.historial?.[0]?.fecha || "").localeCompare(a.historial?.[0]?.fecha || ""));
}

async function obtenerPedido(pedidoId) {
  const doc = await db.collection("pedidos").doc(pedidoId).get();
  return doc.exists ? { id: doc.id, ...doc.data() } : null;
}

async function cambiarEstadoPedido(pedidoId, pedidoActual, nuevoEstado, usuarioId, nota = "", extras = {}) {
  if (!puedeTransicionar(pedidoActual.estado, nuevoEstado)) {
    throw new Error(`Transición inválida: no se puede pasar de "${pedidoActual.estado}" a "${nuevoEstado}".`);
  }

  if (nuevoEstado === "cancelado") {
    await devolverStockPedido(pedidoActual.detalles || [], `Pedido #${pedidoId.slice(0, 6)} cancelado`, usuarioId);
  }

  const nuevoHistorial = [
    ...(pedidoActual.historial || []),
    {
      estado_nuevo: nuevoEstado,
      fecha: new Date().toISOString(),
      nota
    }
  ];

  await db.collection("pedidos").doc(pedidoId).update({
    estado: nuevoEstado,
    historial: nuevoHistorial,
    ...extras
  });
}

// ── DATOS INICIALES (EJECUTABLE DESDE CONSOLA F12) ───────────────────────────
const CATEGORIAS_STEAM_BASE = [
  { nombre: "RPG", descripcion: "Juegos de rol y progresión de personajes", activo: true },
  { nombre: "Rol", descripcion: "Aventuras narrativas y simulación de roles", activo: true },
  { nombre: "Fantasía", descripcion: "Mundos mágicos, épicos y medievales", activo: true },
  { nombre: "Anime", descripcion: "Estética japonesa, JRPG y novelas visuales", activo: true },
  { nombre: "Acción", descripcion: "Combate intenso, hack and slash y aventura", activo: true },
  { nombre: "Shooters / FPS", descripcion: "Disparos en primera y tercera persona", activo: true },
  { nombre: "Deportes y Carreras", descripcion: "Simuladores deportivos y conducción", activo: true },
  { nombre: "Terror y Supervivencia", descripcion: "Survival horror y suspenso", activo: true },
  { nombre: "Estrategia e Indie", descripcion: "Táctica, gestión y juegos independientes", activo: true }
];

async function reiniciarCategoriasSteam() {
  const snap = await db.collection("categorias").get();
  for (const doc of snap.docs) {
    await doc.ref.delete();
  }
  for (const c of CATEGORIAS_STEAM_BASE) {
    await db.collection("categorias").add(c);
  }
  console.log("Categorías reiniciadas con los 9 géneros estilo Steam.");
}

async function cargarDatosIniciales() {
  const zonasBase = [
    { nombre: "Entrega Digital (Correo / Chat ULEAM)", tarifa: 0.00, activo: true },
    { nombre: "Facultad Ciencias de la Vida y Tecnologías (Campus)", tarifa: 0.50, activo: true },
    { nombre: "Bloque Central / Biblioteca ULEAM", tarifa: 0.50, activo: true }
  ];
  for (const c of CATEGORIAS_STEAM_BASE) await db.collection("categorias").add(c);
  for (const z of zonasBase) await db.collection("zonas_delivery").add(z);
  console.log("Categorías y modalidades de entrega de SteamStore ULEAM cargadas correctamente.");
}
