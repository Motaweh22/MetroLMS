import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { WhatsAppFloatingFab } from '@/features/whatsapp/components/WhatsAppFloatingFab';
import { MetadataEditor } from '@/features/course-builder/components/MetadataEditor';
import type { Course } from '@/core/courses/types';

vi.mock('@/features/auth', () => ({
  useAuth: () => ({
    user: {
      id: '101',
      name: 'متدرب تجريبي',
      role: 'user',
      jobTitle: 'فني تشغيل',
    },
  }),
}));

vi.mock('@/features/whatsapp/hooks/usePublicSupportContacts', () => ({
  usePublicSupportContacts: () => ({
    contacts: [],
    isLoading: false,
  }),
}));

describe('Course WhatsApp Inheritance', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('inherits lecturerPhone in WhatsAppFloatingFab when course has no custom whatsappContacts and lecturerId is present', () => {
    render(
      <WhatsAppFloatingFab
        config={{
          context: 'course',
          course: {
            id: '12',
            title: 'أساسيات السلامة',
            lecturerId: '42',
            lecturerName: 'م. أحمد محمود',
            lecturerPhone: '+201012345678',
            whatsappContacts: [],
          },
        }}
      />
    );

    fireEvent.click(screen.getByTestId('wa-fab-btn'));

    const contactItem = screen.getByTestId('wa-contact-item-42');
    expect(contactItem).toBeInTheDocument();
    expect(contactItem).toHaveTextContent('م. أحمد محمود');
    expect(contactItem).toHaveTextContent('محاضر المقرر');
    expect(screen.queryByTestId('wa-empty-state')).not.toBeInTheDocument();
  });

  it('inherits lecturerPhone even when only primaryLecturerId is provided (no lecturerId)', () => {
    render(
      <WhatsAppFloatingFab
        config={{
          context: 'course',
          course: {
            id: '12',
            title: 'أساسيات السلامة',
            primaryLecturerId: 77,
            lecturerName: 'م. سارة علي',
            lecturerPhone: '01123456789',
            whatsappContacts: [],
          },
        }}
      />
    );

    fireEvent.click(screen.getByTestId('wa-fab-btn'));

    const contactItem = screen.getByTestId('wa-contact-item-77');
    expect(contactItem).toBeInTheDocument();
    expect(contactItem).toHaveTextContent('م. سارة علي');
  });

  it('prefers custom whatsappContacts override over inherited lecturerPhone', () => {
    render(
      <WhatsAppFloatingFab
        config={{
          context: 'course',
          course: {
            id: '12',
            title: 'أساسيات السلامة',
            lecturerId: '42',
            lecturerName: 'م. أحمد محمود',
            lecturerPhone: '+201012345678',
            whatsappContacts: [
              { name: 'منسق الدورة', number: '01555555555', role: 'دعم المقرر' },
            ],
          },
        }}
      />
    );

    fireEvent.click(screen.getByTestId('wa-fab-btn'));

    expect(screen.getByTestId('wa-contact-item-course_wa_0')).toHaveTextContent('منسق الدورة');
    expect(screen.queryByTestId('wa-contact-item-42')).not.toBeInTheDocument();
  });

  it('displays the inherited lecturerPhone in MetadataEditor when override is disabled', () => {
    const course: Course = {
      id: '12',
      title: 'أساسيات السلامة',
      description: 'وصف',
      level: 'مبتدئ',
      estimatedHours: 4,
      rating: 5,
      ratingCount: 1,
      enrollmentCount: 10,
      status: 'published',
      lecturerId: '42',
      lecturerName: 'م. أحمد محمود',
      lecturerPhone: '+201012345678',
      whatsappContacts: [],
      chapters: [],
    };

    render(<MetadataEditor course={course} onChange={vi.fn()} isAdmin={true} />);

    const infoBox = screen.getByTestId('wa-inherited-info');
    expect(infoBox).toHaveTextContent('م. أحمد محمود');
    expect(infoBox).toHaveTextContent('01012345678');
  });
});
