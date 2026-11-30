const { S3Client, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const { config } = require('../config');

let client;

function s3() {
    const { accessKeyId, secretAccessKey, region } = config.aws;
    client ||= new S3Client({ region, credentials: { accessKeyId, secretAccessKey } });
    return client;
}

async function readImage(key) {
    const object = await s3().send(new GetObjectCommand({ Bucket: config.aws.bucket, Key: key }));
    return Buffer.from(await object.Body.transformToByteArray());
}

async function uploadImage(key, buffer) {
    await s3().send(new PutObjectCommand({ Bucket: config.aws.bucket, Key: key, Body: buffer, ContentType: 'image/jpeg' }));
}

async function saveImage(filename, buffer) {
    const { folder } = config.aws;
    const key = folder ? `${folder.replace(/\/+$/, '')}/${filename}` : filename;
    await uploadImage(key, buffer);
    return key;
}

module.exports = { saveImage, readImage, uploadImage };
