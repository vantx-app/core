import "reflect-metadata";
import { RequestMethod, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import cookieParser from "cookie-parser";
import { AppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.use(cookieParser());
  app.setGlobalPrefix("v1", {
    exclude: [{ path: "health", method: RequestMethod.GET }],
  });

  const allowedOrigins = (
    process.env.CORS_ORIGINS ||
    "https://fleet.vantx.app,https://dashboard.vantx.app,https://vantx.app,http://localhost:3000,http://localhost:3001"
  )
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  app.enableCors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`Origin not allowed by CORS: ${origin}`));
      }
    },
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  app.enableShutdownHooks();

  const port = parseInt(process.env.PORT || "8000", 10);
  const host = process.env.HOST || "0.0.0.0";
  await app.listen(port, host);
  console.log(`[vantx-api] Listening on http://${host}:${port}`);
}

bootstrap();
