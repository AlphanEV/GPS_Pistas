// =======================================================
// passwordToggle.js - Botón de "mostrar/ocultar contraseña"
// =======================================================
// Delegado en document para funcionar también con inputs que se agreguen
// después (p. ej. el modal de usuario, que se reutiliza para crear/editar).
// Ojo cerrado = contraseña oculta. Ojo abierto = contraseña visible.
document.addEventListener('click', function (evento) {
    const boton = evento.target.closest('.btn-mostrar-password');
    if (!boton) return;

    const input = document.getElementById(boton.dataset.target);
    if (!input) return;

    const mostrando = input.type === 'text';
    const nuevoEstado = !mostrando; // true = va a mostrarse la contraseña

    input.type = nuevoEstado ? 'text' : 'password';

    const iconoAbierto = boton.querySelector('.icono-ojo-abierto');
    const iconoCerrado = boton.querySelector('.icono-ojo-cerrado');
    if (iconoAbierto) iconoAbierto.hidden = !nuevoEstado;
    if (iconoCerrado) iconoCerrado.hidden = nuevoEstado;

    boton.setAttribute('aria-pressed', String(nuevoEstado));
    boton.setAttribute('aria-label', nuevoEstado ? 'Ocultar contraseña' : 'Mostrar contraseña');
    boton.title = boton.getAttribute('aria-label');

    // Mantener el foco y el cursor en el campo, no en el botón.
    input.focus({ preventScroll: true });
});