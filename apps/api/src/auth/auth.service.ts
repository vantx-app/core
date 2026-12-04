import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
} from "@nestjs/common";
import * as jwt from "jsonwebtoken";
import { hashPassword, OrganizationStatus, verifyPassword } from "@vantx/database";
import type { Response } from "express";
import { PrismaService } from "../prisma/prisma.service";
import { AuthUser, JwtPayload, SESSION_COOKIE_NAME } from "./auth.types";

@Injectable()
export class AuthService {
  private readonly jwtSecret: string;
  private readonly cookieDomain: string | undefined;
  private readonly isProd: boolean;

  constructor(private readonly prisma: PrismaService) {
    this.isProd = process.env.NODE_ENV === "production";
    const configured = process.env.JWT_SECRET?.trim();
    if (!configured && this.isProd) {
      throw new Error("JWT_SECRET must be set in production");
    }
    this.jwtSecret = configured || "vantx-dev-insecure-jwt-secret-change-me";
    this.cookieDomain = process.env.COOKIE_DOMAIN?.trim() || undefined;
  }

  signToken(payload: JwtPayload): string {
    return jwt.sign(payload, this.jwtSecret, { expiresIn: "14d" });
  }

  verifyToken(token: string): JwtPayload {
    try {
      return jwt.verify(token, this.jwtSecret) as JwtPayload;
    } catch {
      throw new UnauthorizedException("Sesión inválida o expirada");
    }
  }

  setSessionCookie(res: Response, token: string): void {
    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: this.isProd,
      sameSite: "lax",
      domain: this.cookieDomain,
      path: "/",
      maxAge: 14 * 24 * 60 * 60 * 1000,
    });
  }

  clearSessionCookie(res: Response): void {
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: this.isProd,
      sameSite: "lax",
      domain: this.cookieDomain,
      path: "/",
    });
  }

  async login(emailRaw: string, password: string): Promise<{ user: AuthUser; token: string }> {
    const email = emailRaw.trim().toLowerCase();
    const record = await this.prisma.user.findUnique({
      where: { email },
      include: { organization: true },
    });

    if (!record || !record.isActive || !verifyPassword(password, record.passwordHash)) {
      throw new UnauthorizedException("Credenciales inválidas");
    }

    if (
      record.organization &&
      record.organization.status !== OrganizationStatus.ACTIVE &&
      record.role !== "SUPER_ADMIN"
    ) {
      throw new UnauthorizedException("Tu organización se encuentra suspendida");
    }

    await this.prisma.user.update({
      where: { id: record.id },
      data: { lastLoginAt: new Date() },
    });

    const user: AuthUser = {
      id: record.id,
      email: record.email,
      fullName: record.fullName,
      role: record.role,
      orgId: record.orgId,
      orgName: record.organization?.name ?? null,
    };

    const token = this.signToken({
      sub: user.id,
      role: user.role,
      orgId: user.orgId,
    });

    return { user, token };
  }

  async loadActiveUser(userId: string): Promise<AuthUser | null> {
    const record = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { organization: true },
    });
    if (!record || !record.isActive) return null;
    if (
      record.organization &&
      record.organization.status !== OrganizationStatus.ACTIVE &&
      record.role !== "SUPER_ADMIN"
    ) {
      return null;
    }
    return {
      id: record.id,
      email: record.email,
      fullName: record.fullName,
      role: record.role,
      orgId: record.orgId,
      orgName: record.organization?.name ?? null,
    };
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    if (newPassword.length < 8) {
      throw new BadRequestException("La nueva contraseña debe tener al menos 8 caracteres");
    }
    const record = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!record || !verifyPassword(currentPassword, record.passwordHash)) {
      throw new UnauthorizedException("Contraseña actual incorrecta");
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: hashPassword(newPassword) },
    });
  }
}
