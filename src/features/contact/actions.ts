'use server';

import { revalidatePath } from 'next/cache';
import prisma from '@/lib/prisma';
import { P } from '@/lib/permissions';
import { authenticateUser } from '@/features/auth/actions';
import { createAuditLog } from '@/features/audit-log/registro';

import {
  contactSchema,
  contactWithCreditorSchema,
  updateContactSchema,
  deleteContactSchema,
  addContactToCreditorSchema,
  getAllContactsSchema,
  getContactByIdSchema,
} from './schemas';

import type { Contact, ContactWithCreditor } from './schemas';
import { registrarErrorDeAction } from '@/lib/error-de-action';

export async function getAllContacts(): Promise<{
  success: boolean;
  data?: ContactWithCreditor[];
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    // Check permission
    if (!user.permissions.includes(P.VER_ACREEDORES)) {
      throw new Error('No tiene permisos para: Ver acreedores');
    }

    const contacts = await prisma.contact.findMany({
      where: {
        tenantId,
      },
      include: {
        creditor: true,
      },
      orderBy: {
        name: 'asc',
      },
    });

    const validated = getAllContactsSchema.parse(contacts);
    return {
      success: true,
      data: validated,
    };
  } catch (error) {
    registrarErrorDeAction('Error fetching contacts', error, {
      action: 'get-all-contacts',
    });
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Error al obtener contactos',
    };
  }
}

export async function getContactById(id: string): Promise<{
  success: boolean;
  data?: ContactWithCreditor;
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    // Check permission
    if (!user.permissions.includes(P.VER_ACREEDORES)) {
      throw new Error('No tiene permisos para: Ver acreedores');
    }

    // Validate input
    const validatedId = getContactByIdSchema.parse(id);

    const contact = await prisma.contact.findUnique({
      where: {
        id: validatedId,
        tenantId,
      },
      include: {
        creditor: true,
      },
    });

    if (!contact) {
      throw new Error('Contacto no encontrado');
    }

    const validated = contactWithCreditorSchema.parse(contact);
    return {
      success: true,
      data: validated,
    };
  } catch (error) {
    registrarErrorDeAction('Error fetching contact', error, {
      action: 'get-contact-by-id',
    });
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Error al obtener contacto',
    };
  }
}

export async function addContactToCreditor(input: unknown): Promise<{
  success: boolean;
  data?: Contact;
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    // Check permission
    if (!user.permissions.includes(P.CREAR_ACREEDORES)) {
      throw new Error('No tiene permisos para: Crear acreedores');
    }

    // Validate input
    const validatedInput = addContactToCreditorSchema.parse(input);
    const { creditorId, ...contactData } = validatedInput;

    const contact = await prisma.contact.create({
      data: {
        ...contactData,
        creditorId,
        tenantId,
      },
    });

    revalidatePath('/creditors');

    await createAuditLog({
      action: 'created',
      entityType: 'contact',
      entityId: contact.id,
      entityName: contact.name,
      actor: {
        userId: user.id,
        userName: user.name,
        userCedula: user.professionalCard,
      },
      tenantId,
    });

    const validated = contactSchema.parse(contact);
    return {
      success: true,
      data: validated,
    };
  } catch (error) {
    registrarErrorDeAction('Error creating contact', error, {
      action: 'add-contact-to-creditor',
    });
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Error al crear contacto',
    };
  }
}

export async function updateContact(input: unknown): Promise<{
  success: boolean;
  data?: Contact;
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    // Check permission
    if (!user.permissions.includes(P.EDITAR_ACREEDORES)) {
      throw new Error('No tiene permisos para: Editar acreedores');
    }

    // Validate input
    const validatedInput = updateContactSchema.parse(input);
    const { id, ...data } = validatedInput;

    const contact = await prisma.contact.update({
      where: {
        id,
        tenantId,
      },
      data,
    });

    revalidatePath('/contacts');
    revalidatePath('/creditors');

    await createAuditLog({
      action: 'updated',
      entityType: 'contact',
      entityId: contact.id,
      entityName: contact.name,
      actor: {
        userId: user.id,
        userName: user.name,
        userCedula: user.professionalCard,
      },
      tenantId,
    });

    const validated = contactSchema.parse(contact);
    return {
      success: true,
      data: validated,
    };
  } catch (error) {
    registrarErrorDeAction('Error updating contact', error, {
      action: 'update-contact',
    });
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Error al actualizar contacto',
    };
  }
}

export async function deleteContact(input: unknown): Promise<{
  success: boolean;
  data?: Contact;
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    // Check permission
    if (!user.permissions.includes(P.ELIMINAR_ACREEDORES)) {
      throw new Error('No tiene permisos para: Eliminar acreedores');
    }

    // Validate input
    const { id } = deleteContactSchema.parse(input);

    const deletedContact = await prisma.contact.delete({
      where: {
        id,
        tenantId,
      },
    });

    revalidatePath('/contacts');
    revalidatePath('/creditors');

    await createAuditLog({
      action: 'deleted',
      entityType: 'contact',
      entityId: deletedContact.id,
      entityName: deletedContact.name,
      actor: {
        userId: user.id,
        userName: user.name,
        userCedula: user.professionalCard,
      },
      tenantId,
    });

    const validated = contactSchema.parse(deletedContact);
    return {
      success: true,
      data: validated,
    };
  } catch (error) {
    registrarErrorDeAction('Error deleting contact', error, {
      action: 'delete-contact',
    });
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Error al eliminar contacto',
    };
  }
}
