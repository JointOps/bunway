---
title: File Upload Middleware
description: Handle multipart file uploads with bunWay's multer-compatible upload middleware, supporting memory and disk storage.
---

# File Upload Middleware

`upload` reads multipart forms with files, into memory or onto disk.

::: tip Coming from Express?
The methods, the `limits` and the file objects are those of `multer`. Two differences: errors are [answered directly](#error-handling) instead of going to your error middleware, and there are [default limits](#limits). Storage engines written for `multer` work in `storage`. The `multer` package itself runs on bunWay too.
:::

## Quick Start

```ts
import bunway, { upload } from 'bunway';

const app = bunway();

app.post('/avatar', upload.single('avatar'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file sent' });
  res.json({
    filename: req.file.originalname,
    size: req.file.size
  });
});

app.listen(3000);
```

::: code-group

```ts [Server]
app.post('/avatar', upload.single('avatar'), (req, res) => {
  res.json({ file: req.file });
});
```

```bash [Client]
curl -X POST http://localhost:3000/avatar \
  -F "avatar=@photo.jpg"
```

:::

## Upload Strategies

### Single File

Accept one file from a named field. The file is on `req.file`, which is `null` if none was sent. Text fields are on `req.body`.

```ts
app.post('/avatar', upload.single('avatar'), (req, res) => {
  // req.file → UploadedFile
  res.json({
    name: req.file.originalname,
    type: req.file.mimetype,
    size: req.file.size
  });
});
```

### Multiple Files (Same Field)

Accept up to `maxCount` files (default 10) from a single field. Files are available on `req.files` as an array. In TypeScript its type covers both the array and the object of `fields()`, so name the one you use: `import type { UploadedFile } from "bunway"`.

```ts
app.post('/photos', upload.array('photos', 5), (req, res) => {
  const files = req.files as UploadedFile[];
  res.json({
    count: files.length,
    files: files.map(f => f.originalname)
  });
});
```

### Mixed Fields

Accept files from multiple named fields, each with its own max count. Files are available on `req.files` as an object keyed by field name.

```ts
app.post('/profile', upload.fields([
  { name: 'avatar', maxCount: 1 },
  { name: 'gallery', maxCount: 8 }
]), (req, res) => {
  const files = req.files as Record<string, UploadedFile[]>;
  // A field without a file is missing from the object
  const avatar = files.avatar?.[0];
  const gallery = files.gallery ?? [];

  res.json({
    avatar: avatar?.originalname,
    galleryCount: gallery.length
  });
});
```

### Text Only (No Files)

Accept only text fields. A file gives `400`.

```ts
app.post('/text-form', upload.none(), (req, res) => {
  // req.body contains text fields only
  res.json(req.body);
});
```

### Any Files

Accept files from any field name. Files are available on `req.files` as an array.

```ts
app.post('/upload', upload.any(), (req, res) => {
  res.json({ count: (req.files as UploadedFile[]).length });
});
```

::: warning Use with caution
`upload.any()` accepts files from any field. Prefer `upload.single()`, `upload.array()`, or `upload.fields()` to enforce expected fields explicitly.
:::

## Configured Instance

By default files stay in memory, with at most 10 MB per file, 10 files (or your `maxCount`) and 100 fields; more gives `413`. Create a configured instance for more control:

```ts
import { upload, diskStorage } from 'bunway';

const configured = upload({
  storage: diskStorage({
    destination: './uploads',
    filename: (req, file, cb) => {
      cb(null, `${crypto.randomUUID()}-${file.originalname}`);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Only images allowed'), false);
  }
});

app.post('/avatar', configured.single('avatar'), (req, res) => {
  res.json({ path: req.file.path });
});
```

## Storage Engines

### Memory Storage (Default)

Files are stored as `Buffer` in memory. Best for small files or when you need to process data before saving.

```ts
import { upload, memoryStorage } from 'bunway';

const configured = upload({ storage: memoryStorage() });

app.post('/process', configured.single('file'), (req, res) => {
  // req.file.buffer → Buffer containing the file data
  const content = req.file.buffer.toString('utf-8');
  res.json({ length: content.length });
});
```

::: warning Memory usage
Memory storage holds entire files in memory. For large files or high traffic, use disk storage instead.
:::

### Disk Storage

Files are written to disk while they arrive. Use this for large files.

```ts
import { upload, diskStorage } from 'bunway';

const configured = upload({
  storage: diskStorage({
    destination: './uploads',
    filename: (req, file, cb) => {
      const uniqueName = `${crypto.randomUUID()}-${file.originalname}`;
      cb(null, uniqueName);
    }
  })
});

app.post('/upload', configured.single('document'), (req, res) => {
  // req.file.path → full path to saved file
  // req.file.destination → './uploads'
  // req.file.filename → generated filename
  res.json({ path: req.file.path });
});
```

#### Disk Storage Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `destination` | `string \| (req, file, cb) => void` | `./uploads` | Directory for the files. Created if missing |
| `filename` | `(req, file, cb) => void` | a random UUID, without extension | File name on disk. An existing file is overwritten |

Dynamic destination based on request data:

```ts
const configured = upload({
  storage: diskStorage({
    destination: (req, file, cb) => {
      const dir = file.mimetype.startsWith('image/')
        ? './uploads/images'
        : './uploads/documents';
      cb(null, dir);
    },
    filename: (req, file, cb) => {
      cb(null, `${Date.now()}-${file.originalname}`);
    }
  })
});
```

## File Object

`originalname` has no directories in it, so it is safe to use in a file name, unless you set `preservePath: true`. The name and `mimetype` come from the client and say nothing certain about the content. Do not serve uploads from your own site without checking them.

Each uploaded file has the following shape:

```ts
interface UploadedFile {
  fieldname: string;      // Form field name
  originalname: string;   // Original filename from client
  encoding: string;       // File encoding (e.g., '7bit')
  mimetype: string;       // MIME type (e.g., 'image/png')
  size: number;           // File size in bytes
  buffer?: Buffer;        // File contents (memory storage only)
  destination?: string;   // Upload directory (disk storage only)
  filename?: string;      // Generated filename (disk storage only)
  path?: string;          // Full file path (disk storage only)
}
```

## Limits

More than allowed gives `413`:

```ts
const configured = upload({
  limits: {
    fileSize: 5 * 1024 * 1024,   // 5 MB max file size
    files: 10,                    // Max 10 files
    fields: 20,                   // Max 20 non-file fields
    fieldSize: 1024,              // Max field value size (bytes)
    fieldNameSize: 100,           // Max field name length (bytes)
    parts: 30                     // Max total parts (files + fields)
  }
});
```

### Limits Reference

| Option | Default | Description |
|--------|------|-------------|
| `fileSize` | 10 MB | Bytes per file |
| `files` | 10, or your `maxCount` | Number of files |
| `fields` | 100 | Number of text fields |
| `fieldSize` | 1 MB | Bytes per text field |
| `fieldNameSize` | 100 | Bytes per field name |
| `parts` | no limit | Files and text fields together |

Bun also limits the whole request, by default to 128 MB. For larger uploads raise [`maxRequestBodySize`](/guide/server-lifecycle) too.

## File Filter

Accept or reject files before they are stored. `cb(null, false)` skips the file without an error, `cb(new Error('…'))` answers `400` with that message:

```ts
const imageOnly = upload({
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);   // Accept
    } else {
      cb(new Error('Only image files are allowed'), false);  // Reject
    }
  }
});

app.post('/avatar', imageOnly.single('avatar'), (req, res) => {
  res.json({ file: req.file.originalname });
});
```

Filter by extension:

```ts
const docsOnly = upload({
  fileFilter: (req, file, cb) => {
    const allowed = ['.pdf', '.doc', '.docx', '.txt'];
    const ext = '.' + file.originalname.split('.').pop().toLowerCase();
    if (allowed.includes(ext)) cb(null, true);
    else cb(new Error(`File type ${ext} not allowed`), false);
  }
});
```

## Error Handling

`upload` answers errors itself with JSON such as `{ "error": "File too large" }`. They do not reach your error middleware. Files already written to disk for this request are removed.

| Condition | Status | Message |
|-----------|--------|---------|
| Missing multipart boundary | 400 | Missing multipart boundary |
| Missing request body | 400 | Missing request body |
| File too large | 413 | File too large |
| Too many files | 413 | Too many files |
| Unexpected field name | 400 | Unexpected field: {name} |
| File sent to `none()` | 400 | File upload not allowed |
| `fileFilter` rejection | 400 | Custom error message |

## Examples

### Profile Picture Upload

```ts
import bunway, { upload, diskStorage } from 'bunway';

const app = bunway();

const extensions = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

const avatarUpload = upload({
  storage: diskStorage({
    destination: './uploads/avatars',
    filename: (req, file, cb) => {
      cb(null, crypto.randomUUID() + extensions[file.mimetype]);
    }
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (Object.hasOwn(extensions, file.mimetype)) cb(null, true);
    else cb(new Error('Only JPEG, PNG, and WebP images are allowed'), false);
  }
});

app.post('/users/:userId/avatar', avatarUpload.single('avatar'), (req, res) => {
  res.json({
    message: 'Avatar uploaded',
    path: req.file.path
  });
});
```

### Multi-File Gallery

```ts
const galleryUpload = upload({
  storage: diskStorage({
    destination: './uploads/gallery'
  }),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 20
  },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Only images allowed'), false);
  }
});

app.post('/gallery', galleryUpload.array('images', 20), (req, res) => {
  const files = req.files as UploadedFile[];
  res.json({
    uploaded: files.length,
    files: files.map(f => ({
      name: f.originalname,
      size: f.size,
      path: f.path
    }))
  });
});
```

### Form with Mixed Fields

```ts
const formUpload = upload({
  storage: diskStorage({ destination: './uploads' }),
  limits: { fileSize: 5 * 1024 * 1024 }
});

app.post('/submit', formUpload.fields([
  { name: 'resume', maxCount: 1 },
  { name: 'coverLetter', maxCount: 1 },
  { name: 'portfolio', maxCount: 5 }
]), (req, res) => {
  const files = req.files as Record<string, UploadedFile[]>;
  const resume = files.resume?.[0];
  const coverLetter = files.coverLetter?.[0];
  const portfolio = files.portfolio ?? [];

  res.json({
    applicant: req.body.name,
    email: req.body.email,
    resume: resume?.originalname,
    coverLetter: coverLetter?.originalname,
    portfolioCount: portfolio.length
  });
});
```

## Migration from multer

`dest`, `storage`, `fileFilter`, `limits` and `preservePath` are the same:

```js
// Express + multer
const multer = require('multer');
const upload = multer({ dest: './uploads' });
app.post('/upload', upload.single('file'), handler);

// bunWay
import { upload } from 'bunway';
const configured = upload({ dest: './uploads' });
app.post('/upload', configured.single('file'), handler);
```
