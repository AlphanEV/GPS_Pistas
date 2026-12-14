'use strict';

function requiereSesion(req, res, next) {
    if (!req.session || !req.session.usuario) {
        return res.status(401).json({ ok: false, error: 'Debes iniciar sesión' });
    }
    next();
}
function requiereRol(...rolesPermitidos) {
    return (req, res, next) => {
        if (!req.session || !req.session.usuario) {
            return res.status(401).json({ ok: false, error: 'Debes iniciar sesión' });
        }
        if (!rolesPermitidos.includes(req.session.usuario.rol)) {
            return res.status(403).json({ ok: false, error: 'No tienes permiso para esta acción' });
        }
        next();
    };
}
function requierePermiso(permisoRequerido) {
    return (req, res, next) => {
        const usuario = req.session && req.session.usuario;
        
        if (!usuario) {
            return res.status(401).json({ ok: false, error: 'No hay sesión activa' });
        }

        if (usuario.rol === 'admin') {
            return next();
        }

        const config = usuario.configuracion || {};
        const permisos = config.permisos || [];

        if (permisos.includes('todo') || permisos.includes(permisoRequerido)) {
            return next();
        }

        return res.status(403).json({ ok: false, error: 'No tienes permiso para realizar esta acción.' });
    };
}

module.exports = {
    requiereSesion,
    requiereRol,
    requierePermiso
};