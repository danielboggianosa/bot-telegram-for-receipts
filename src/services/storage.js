const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { config } = require('../config');

let client;

async function saveImage(filename, buffer) {
    const { accessKeyId, secretAccessKey, region, bucket, folder } = config.aws;
    client ||= new S3Client({ region, credentials: { accessKeyId, secretAccessKey } });
    const key = folder ? `${folder.replace(/\/+$/, '')}/${filename}` : filename;
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: 'image/jpeg' }));
    return key;
}

module.exports = { saveImage };
