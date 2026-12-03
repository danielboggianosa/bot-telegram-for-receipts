const fs = require('fs');
const { pipeline } = require('stream/promises');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { config } = require('../config');

let client;

function s3() {
    const { accessKeyId, secretAccessKey, region, endpoint } = config.aws;
    client ||= new S3Client({
        region, credentials: { accessKeyId, secretAccessKey },
        ...(endpoint && { endpoint, forcePathStyle: true }),
        // Sin sumas automáticas: un enlace firmado no puede exigir la de un archivo que aún no conoce.
        requestChecksumCalculation: 'WHEN_REQUIRED',
    });
    return client;
}

const inFolder = (path) => {
    const { folder } = config.aws;
    return folder ? `${folder.replace(/\/+$/, '')}/${path}` : path;
};

async function readImage(key) {
    const object = await s3().send(new GetObjectCommand({ Bucket: config.aws.bucket, Key: key }));
    return Buffer.from(await object.Body.transformToByteArray());
}

async function uploadImage(key, buffer) {
    await s3().send(new PutObjectCommand({ Bucket: config.aws.bucket, Key: key, Body: buffer, ContentType: 'image/jpeg' }));
}

async function deleteImage(key) {
    await s3().send(new DeleteObjectCommand({ Bucket: config.aws.bucket, Key: key }));
}

async function saveImage(filename, buffer) {
    const key = inFolder(filename);
    await uploadImage(key, buffer);
    return key;
}

async function uploadFile(key, path, contentType) {
    const { size } = await fs.promises.stat(path);
    await s3().send(new PutObjectCommand({
        Bucket: config.aws.bucket, Key: key, Body: fs.createReadStream(path), ContentLength: size, ContentType: contentType,
    }));
    return size;
}

// Descarga a disco sin pasar de `maxBytes`. Devuelve false si el archivo es mayor.
async function downloadFile(key, path, maxBytes) {
    const object = await s3().send(new GetObjectCommand({ Bucket: config.aws.bucket, Key: key }));
    if (object.ContentLength > maxBytes) {
        object.Body.destroy();
        return false;
    }
    await pipeline(object.Body, fs.createWriteStream(path));
    return true;
}

// Enlaces temporales para que el navegador transfiera archivos grandes directamente con el bucket privado.
const downloadUrl = (key, filename, seconds) => getSignedUrl(s3(), new GetObjectCommand({
    Bucket: config.aws.bucket, Key: key, ResponseContentDisposition: `attachment; filename="${filename}"`,
}), { expiresIn: seconds });
const uploadUrl = (key, contentType, seconds) => getSignedUrl(s3(), new PutObjectCommand({
    Bucket: config.aws.bucket, Key: key, ContentType: contentType,
}), { expiresIn: seconds, signableHeaders: new Set(['content-type']) });

module.exports = { deleteImage, saveImage, readImage, uploadImage, uploadFile, downloadFile, downloadUrl, uploadUrl, inFolder };
