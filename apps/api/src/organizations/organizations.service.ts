import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  BusinessBranch,
  hashPassword,
  OrganizationStatus,
  UserRole,
} from "@vantx/database";
import { PrismaService } from "../prisma/prisma.service";

function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
}

@Injectable()
export class OrganizationsService {
  constructor(private readonly prisma: PrismaService) {}

  async listAll() {
    return this.prisma.organization.findMany({
      orderBy: { name: "asc" },
      include: {
        _count: {
          select: { vehicles: true, users: true },
        },
      },
    });
  }

  async create(input: {
    name: string;
    slug?: string;
    enabledBranches?: BusinessBranch[];
    notes?: string;
  }) {
    const slug = (input.slug ? slugify(input.slug) : slugify(input.name)) || "";
    if (!slug) {
      throw new BadRequestException("Nombre u slug inválido");
    }
    const exists = await this.prisma.organization.findUnique({ where: { slug } });
    if (exists) {
      throw new ConflictException(`Ya existe una organización con slug "${slug}"`);
    }
    return this.prisma.organization.create({
      data: {
        name: input.name.trim(),
        slug,
        status: OrganizationStatus.ACTIVE,
        enabledBranches:
          input.enabledBranches && input.enabledBranches.length > 0
            ? input.enabledBranches
            : [BusinessBranch.ASSET_TRACKING],
        notes: input.notes?.trim() || null,
      },
    });
  }

  async update(
    id: string,
    input: {
      name?: string;
      status?: OrganizationStatus;
      enabledBranches?: BusinessBranch[];
      notes?: string | null;
    },
  ) {
    const org = await this.prisma.organization.findUnique({ where: { id } });
    if (!org) throw new NotFoundException("Organización no encontrada");

    return this.prisma.organization.update({
      where: { id },
      data: {
        name: input.name?.trim(),
        status: input.status,
        enabledBranches: input.enabledBranches,
        notes: input.notes !== undefined ? input.notes : undefined,
      },
    });
  }

  async listUsers(orgId?: string) {
    return this.prisma.user.findMany({
      where: orgId ? { orgId } : undefined,
      orderBy: [{ role: "asc" }, { fullName: "asc" }],
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        orgId: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
        organization: { select: { id: true, name: true, slug: true } },
      },
    });
  }

  async createUser(input: {
    email: string;
    password: string;
    fullName: string;
    role: UserRole;
    orgId?: string | null;
  }) {
    const email = input.email.trim().toLowerCase();
    const exists = await this.prisma.user.findUnique({ where: { email } });
    if (exists) {
      throw new ConflictException(`El correo ${email} ya está registrado`);
    }
    if (input.role !== UserRole.SUPER_ADMIN && !input.orgId) {
      throw new BadRequestException(
        "Los usuarios no administradores deben pertenecer a una organización",
      );
    }

    return this.prisma.user.create({
      data: {
        email,
        passwordHash: hashPassword(input.password),
        fullName: input.fullName.trim(),
        role: input.role,
        orgId: input.orgId || null,
        isActive: true,
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        orgId: true,
        isActive: true,
        createdAt: true,
      },
    });
  }

  async updateUser(
    id: string,
    input: {
      fullName?: string;
      role?: UserRole;
      orgId?: string | null;
      isActive?: boolean;
      newPassword?: string;
    },
  ) {
    const existing = await this.prisma.user.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException("Usuario no encontrado");

    return this.prisma.user.update({
      where: { id },
      data: {
        fullName: input.fullName?.trim(),
        role: input.role,
        orgId: input.orgId !== undefined ? input.orgId : undefined,
        isActive: input.isActive,
        passwordHash: input.newPassword
          ? hashPassword(input.newPassword)
          : undefined,
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        orgId: true,
        isActive: true,
        lastLoginAt: true,
      },
    });
  }
}
