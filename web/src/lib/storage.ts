import "server-only";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

/** CV files in Amazon S3 (the app's S3 integration sets BUCKET_NAME and BUCKET_REGION). Server code only. */
let s3: S3Client | undefined;
const client = () => (s3 ??= new S3Client({ region: process.env.BUCKET_REGION || process.env.AWS_REGION }));
const bucket = () => {
  const b = process.env.BUCKET_NAME;
  if (!b) throw new Error("File storage isn't connected (BUCKET_NAME is missing).");
  return b;
};

export async function putFile(key: string, body: Buffer, contentType: string) {
  await client().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: contentType }));
}

export async function getFile(key: string): Promise<Buffer | null> {
  try {
    const r = await client().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
    return r.Body ? Buffer.from(await r.Body.transformToByteArray()) : null;
  } catch {
    return null;
  }
}

export async function deleteFile(key: string) {
  await client().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key })).catch(() => null);
}
