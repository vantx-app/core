import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { UserRole } from "@vantx/database";
import { IS_PUBLIC_KEY, ROLES_KEY } from "./auth.decorators";
import { AuthService } from "./auth.service";
import { SESSION_COOKIE_NAME } from "./auth.types";

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest();
    let token: string | undefined = req.cookies?.[SESSION_COOKIE_NAME];
    if (!token) {
      const authHeader: string | undefined = req.headers?.authorization;
      if (authHeader?.startsWith("Bearer ")) {
        token = authHeader.slice(7).trim();
      }
    }

    if (!token) {
      throw new UnauthorizedException("Autenticación requerida");
    }

    const payload = this.authService.verifyToken(token);
    const user = await this.authService.loadActiveUser(payload.sub);
    if (!user) {
      throw new UnauthorizedException("Usuario inactivo o sesión expirada");
    }

    req.user = user;

    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (requiredRoles && requiredRoles.length > 0) {
      if (!requiredRoles.includes(user.role)) {
        throw new ForbiddenException("Permisos insuficientes");
      }
    }

    return true;
  }
}
