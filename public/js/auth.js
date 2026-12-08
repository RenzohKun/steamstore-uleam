// ── HERENCIA: Clase base Usuario y subclases por rol ─────────────────────────
class Usuario {
  constructor(uid, datos) {
    this.uid = uid;
    this.nombre = datos.nombre || "";
    this.apellido = datos.apellido || "";
    this.correo = datos.correo || "";
    this.rol = datos.rol || "cliente";
    this.activo = datos.activo !== false;
  }
  get nombreCompleto() {
    return `${this.nombre} ${this.apellido}`.trim();
  }
  obtenerRutaInicio() {
    return "/catalogo.html";
  }
}

class Cliente extends Usuario {
  constructor(uid, datos) {
    super(uid, { ...datos, rol: "cliente" });
  }
  obtenerRutaInicio() {
    return "/catalogo.html";
  }
}

class Administrador extends Usuario {
  constructor(uid, datos) {
    super(uid, { ...datos, rol: "administrador" });
  }
  obtenerRutaInicio() {
    return "/admin/dashboard.html";
  }
}

class Despachador extends Usuario {
  constructor(uid, datos) {
    super(uid, { ...datos, rol: "despachador" });
  }
  obtenerRutaInicio() {
    return "/despachador/entregas.html";
  }
}

function crearInstanciaUsuario(uid, datos) {
  switch (datos.rol) {
    case "administrador": return new Administrador(uid, datos);
    case "despachador":   return new Despachador(uid, datos);
    default:              return new Cliente(uid, datos);
  }
}

// ── PATRÓN STATE: Ciclo de vida del pedido ───────────────────────────────────
const TRANSICIONES_VALIDAS = {
  pendiente:          ["confirmado", "cancelado"],
  confirmado:         ["en_preparacion", "cancelado"],
  en_preparacion:     ["en_camino", "listo_para_retirar"],
  en_camino:          ["entregado"],
  listo_para_retirar: ["entregado"],
  entregado:          [],
  cancelado:          []
};

const ETIQUETAS_ESTADO = {
  pendiente:          { texto: "Pendiente",          clase: "bg-warning text-dark" },
  confirmado:         { texto: "Confirmado",         clase: "bg-info text-dark" },
  en_preparacion:     { texto: "Verificando Clave",  clase: "bg-primary" },
  en_camino:          { texto: "En Entrega",         clase: "bg-indigo" },
  listo_para_retirar: { texto: "Listo para Retiro",  clase: "bg-teal" },
  entregado:          { texto: "Entregado",          clase: "bg-success" },
  cancelado:          { texto: "Cancelado",          clase: "bg-danger" }
};

function puedeTransicionar(estadoActual, nuevoEstado) {
  return (TRANSICIONES_VALIDAS[estadoActual] || []).includes(nuevoEstado);
}

// ── POLIMORFISMO: Protección de rutas según rol ──────────────────────────────
let usuarioActual = null;

function protegerPagina(rolesPermitidos = []) {
  auth.onAuthStateChanged(async (user) => {
    if (!user) {
      window.location.href = "/login.html";
      return;
    }
    const datos = await obtenerUsuario(user.uid);
    if (!datos || datos.activo === false) {
      await auth.signOut();
      window.location.href = "/login.html";
      return;
    }
    usuarioActual = crearInstanciaUsuario(user.uid, datos);
    if (rolesPermitidos.length > 0 && !rolesPermitidos.includes(usuarioActual.rol)) {
      window.location.href = usuarioActual.obtenerRutaInicio();
      return;
    }
    const elNombre = document.getElementById("nav-usuario-nombre");
    if (elNombre) elNombre.textContent = usuarioActual.nombreCompleto;
    if (typeof iniciarPagina === "function") {
      iniciarPagina(usuarioActual);
    }
  });
}

async function cerrarSesion() {
  await auth.signOut();
  window.location.href = "/login.html";
}

// ── ATAJO SECRETO PANEL ADMIN: Ctrl + Shift + A ──────────────────────────────
document.addEventListener("keydown", async (e) => {
  if (e.ctrlKey && e.shiftKey && e.key.toUpperCase() === "A") {
    e.preventDefault();
    const user = auth.currentUser;
    if (!user) return;
    const datos = await obtenerUsuario(user.uid);
    if (datos && datos.rol === "administrador") {
      window.location.href = "/admin/dashboard.html";
    }
  }
});

// ── VALIDACIÓN CORREO INSTITUCIONAL ─────────────────────────────────────────
function esCorreoInstitucional(correo) {
  const limpio = (correo || "").trim().toLowerCase();
  return DOMINIOS_PERMITIDOS.some(dominio => limpio.endsWith(dominio));
}

// ── UTILIDADES UI ────────────────────────────────────────────────────────────
function mostrarToast(mensaje, tipo = "info") {
  let contenedor = document.getElementById("toast-container");
  if (!contenedor) {
    contenedor = document.createElement("div");
    contenedor.id = "toast-container";
    contenedor.className = "toast-container position-fixed bottom-0 end-0 p-3";
    contenedor.style.zIndex = "9999";
    document.body.appendChild(contenedor);
  }
  const colores = { success: "text-bg-success", danger: "text-bg-danger", warning: "text-bg-warning", info: "text-bg-primary" };
  const toastEl = document.createElement("div");
  toastEl.className = `toast align-items-center ${colores[tipo] || colores.info} border-0 show mb-2`;
  toastEl.innerHTML = `<div class="d-flex"><div class="toast-body">${mensaje}</div><button type="button" class="btn-close btn-close-white me-2 m-auto" onclick="this.parentElement.parentElement.remove()"></button></div>`;
  contenedor.appendChild(toastEl);
  setTimeout(() => toastEl.remove(), 4000);
}
