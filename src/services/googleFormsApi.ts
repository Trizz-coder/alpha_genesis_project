export interface DriveFormSummary {
  id: string;
  name: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export interface GoogleFormItem {
  itemId?: string;
  title?: string;
  description?: string;
  questionItem?: {
    question?: {
      questionId?: string;
      required?: boolean;
      choiceQuestion?: {
        type?: string;
        options?: { value?: string }[];
      };
      textQuestion?: {
        paragraph?: boolean;
      };
    };
  };
}

export interface GoogleFormResource {
  formId: string;
  info?: {
    title?: string;
    description?: string;
    documentTitle?: string;
  };
  responderUri?: string;
  items?: GoogleFormItem[];
}

export interface GoogleFormResponseRecord {
  responseId: string;
  createTime?: string;
  lastSubmittedTime?: string;
  respondentEmail?: string;
  answers?: Record<
    string,
    {
      questionId?: string;
      textAnswers?: {
        answers?: { value?: string }[];
      };
    }
  >;
}

function assertOk(resp: Response, data: unknown): void {
  if (resp.ok) return;
  const errObj = data as { error?: { message?: string; status?: string } };
  const msg = errObj?.error?.message || `Google API request failed (${resp.status})`;
  throw new Error(msg);
}

export async function listDriveForms(accessToken: string): Promise<DriveFormSummary[]> {
  const q = encodeURIComponent(
    "mimeType='application/vnd.google-apps.form' and trashed=false"
  );
  const fields = encodeURIComponent('files(id,name,modifiedTime,webViewLink)');
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime%20desc&pageSize=20&fields=${fields}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = (await resp.json()) as { files?: DriveFormSummary[] };
  assertOk(resp, data);
  return Array.isArray(data.files) ? data.files : [];
}

export function extractFormId(input: string): string {
  const trimmed = input.trim();
  const match = trimmed.match(/\/forms\/d\/(?:e\/)?([a-zA-Z0-9_-]+)/);
  if (match && match[1]) return match[1];
  return trimmed;
}

export async function getGoogleForm(
  accessToken: string,
  formIdInput: string
): Promise<GoogleFormResource> {
  const safeFormId = encodeURIComponent(extractFormId(formIdInput));
  const resp = await fetch(`https://forms.googleapis.com/v1/forms/${safeFormId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = (await resp.json()) as GoogleFormResource;
  assertOk(resp, data);
  return data;
}

export async function getGoogleFormResponses(
  accessToken: string,
  formIdInput: string
): Promise<GoogleFormResponseRecord[]> {
  const safeFormId = encodeURIComponent(extractFormId(formIdInput));
  const resp = await fetch(`https://forms.googleapis.com/v1/forms/${safeFormId}/responses`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = (await resp.json()) as { responses?: GoogleFormResponseRecord[] };
  assertOk(resp, data);
  return Array.isArray(data.responses) ? data.responses : [];
}

export async function createGoogleForm(
  accessToken: string,
  params: {
    title: string;
    description: string;
    questions: { prompt: string; kind: 'text' | 'choice'; choices?: string[] }[];
  }
): Promise<GoogleFormResource> {
  const createResp = await fetch('https://forms.googleapis.com/v1/forms', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      info: {
        title: params.title.trim(),
        documentTitle: params.title.trim(),
      },
    }),
  });
  const created = (await createResp.json()) as GoogleFormResource;
  assertOk(createResp, created);

  const safeFormId = encodeURIComponent(created.formId);
  const requests: Record<string, unknown>[] = [];

  if (params.description.trim()) {
    requests.push({
      updateFormInfo: {
        info: { description: params.description.trim() },
        updateMask: 'description',
      },
    });
  }

  params.questions.forEach((q, index) => {
    const questionPayload =
      q.kind === 'choice'
        ? {
            required: true,
            choiceQuestion: {
              type: 'RADIO',
              options: (q.choices && q.choices.length > 0 ? q.choices : ['Aye', 'Nay', 'Abstain']).map(
                (v) => ({ value: v })
              ),
            },
          }
        : {
            required: false,
            textQuestion: { paragraph: true },
          };

    requests.push({
      createItem: {
        item: {
          title: q.prompt.trim(),
          questionItem: {
            question: questionPayload,
          },
        },
        location: { index },
      },
    });
  });

  if (requests.length > 0) {
    const batchResp = await fetch(
      `https://forms.googleapis.com/v1/forms/${safeFormId}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ includeFormInResponse: true, requests }),
      }
    );
    const updated = (await batchResp.json()) as { form?: GoogleFormResource };
    assertOk(batchResp, updated);
    if (updated.form) return updated.form;
  }

  return getGoogleForm(accessToken, created.formId);
}

export async function addQuestionToGoogleForm(
  accessToken: string,
  formIdInput: string,
  params: {
    prompt: string;
    kind: 'text' | 'choice';
    choices?: string[];
    insertIndex: number;
  }
): Promise<GoogleFormResource> {
  const safeFormId = encodeURIComponent(extractFormId(formIdInput));
  const questionPayload =
    params.kind === 'choice'
      ? {
          required: true,
          choiceQuestion: {
            type: 'RADIO',
            options: (
              params.choices && params.choices.length > 0
                ? params.choices
                : ['Aye', 'Nay', 'Abstain']
            ).map((v) => ({ value: v })),
          },
        }
      : {
          required: false,
          textQuestion: { paragraph: true },
        };

  const resp = await fetch(`https://forms.googleapis.com/v1/forms/${safeFormId}:batchUpdate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      includeFormInResponse: true,
      requests: [
        {
          createItem: {
            item: {
              title: params.prompt.trim(),
              questionItem: { question: questionPayload },
            },
            location: { index: Math.max(0, params.insertIndex) },
          },
        },
      ],
    }),
  });
  const data = (await resp.json()) as { form?: GoogleFormResource };
  assertOk(resp, data);
  if (data.form) return data.form;
  return getGoogleForm(accessToken, formIdInput);
}

export async function trashGoogleForm(
  accessToken: string,
  formIdInput: string
): Promise<void> {
  const safeFileId = encodeURIComponent(extractFormId(formIdInput));
  const resp = await fetch(`https://www.googleapis.com/drive/v3/files/${safeFileId}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ trashed: true }),
  });
  const data = await resp.json();
  assertOk(resp, data);
}
