import React from 'react';
import { useParams } from '../../lib/router.js';
import { ProjectsApp } from '../ProjectsApp.js';

export const ProjectWorkspace: React.FC = () => {
  const { id, tab } = useParams<{ id: string; tab?: string }>();
  return <ProjectsApp key={`${id}:${tab ?? "overview"}`} autoSelectProjectId={id} autoSelectTab={tab ?? "overview"} />;
};
