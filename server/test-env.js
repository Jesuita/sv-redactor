// Las pruebas nunca usan la cuenta de Cloudinary de verdad (es la misma de producción), aunque esté en .env.
// server/storage.test.js arma la suya, simulada.
delete process.env.CLOUDINARY_URL;
