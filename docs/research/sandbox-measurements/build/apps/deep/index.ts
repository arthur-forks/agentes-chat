import { z } from "zod";
import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { account, defineApp, query } from "@agenteschat/app";

export default defineApp({
  name: "Files",
  description: "Lists the files of a bucket.",
  accounts: { bucket: account({ scope: "app", hosts: ["*.amazonaws.com"], auth: { kind: "secrets", fields: ["keyId", "secret"] } }) },
  tools: {
    list: query({
      description: "Lists files under a prefix.",
      input: z.object({ bucket: z.string(), prefix: z.string().default("") }),
      run: async (_ctx, input) => {
        const s3 = new S3Client({ region: "us-east-1" });
        const page = await s3.send(new ListObjectsV2Command({ Bucket: input.bucket, Prefix: input.prefix }));
        return (page.Contents ?? []).map((o) => ({ key: o.Key ?? "", size: o.Size ?? 0 }));
      },
    }),
  },
});
