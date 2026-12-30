-- Print-only mapping of what pandoc has no LaTeX for.
if not FORMAT:match("latex") then return {} end

function Div(el)
  if el.classes:includes("depth") then
    local out = { pandoc.RawBlock("latex", "\\begin{depthbox}") }
    for _, block in ipairs(el.content) do
      if block.t == "Header" then
        local title = pandoc.utils.stringify(block)
        local target = "\\phantomsection\\label{" .. block.identifier .. "}"
        local contents = "\\addcontentsline{toc}{section}{" .. title .. "}"
        table.insert(out, pandoc.RawBlock("latex", target .. contents .. "{\\sffamily\\bfseries\\large " .. title .. "}\\par"))
      else
        table.insert(out, block)
      end
    end
    table.insert(out, pandoc.RawBlock("latex", "\\end{depthbox}"))
    return out
  end
end

-- Tables are short: set them as one unbreakable block instead of pandoc's longtable.
-- Long names in a table cell may break after a dot, a dash or an underscore.
local escapes = { ["\\"] = "\\textbackslash{}", ["^"] = "\\textasciicircum{}", ["~"] = "\\textasciitilde{}" }
local function breakable(code)
  local tex = code.text:gsub(".", function(c)
    local out = escapes[c] or (c:match("[{}$&#_%%]") and "\\" .. c) or c
    if c:match("[._:/+|,=]") then out = out .. "\\allowbreak{}" end
    if c == "-" then out = "{-}\\allowbreak{}" end
    return out
  end)
  return pandoc.RawInline("latex", "\\texttt{" .. tex .. "}")
end

local function tabular(el)
  el = pandoc.walk_block(el, { Code = breakable })
  local rows = 0
  for _, body in ipairs(el.bodies) do rows = rows + #body.body end
  if rows > 10 or #pandoc.utils.stringify(el) > 700 then
    return pandoc.RawBlock("latex",
      "{\\footnotesize\\sffamily\n" .. pandoc.write(pandoc.Pandoc({ el }), "latex") .. "\n}")
  end
  local tex = pandoc.write(pandoc.Pandoc({ el }), "latex")
  tex = tex:gsub("\\begin{longtable}%[%]", "\\begin{tabular}")
  tex = tex:gsub("\\endhead%s*\\bottomrule\\noalign{}%s*\\endlastfoot", "")
  tex = tex:gsub("\\end{longtable}", "\\bottomrule\\end{tabular}")
  return pandoc.RawBlock("latex", "{\\small\\sffamily\\begin{center}\n" .. tex .. "\n\\end{center}}")
end

-- A shell or BASIC command block.
function CodeBlock(el)
  return pandoc.RawBlock("latex",
    "\\begin{commandbox}\n\\begin{Verbatim}\n" .. el.text .. "\n\\end{Verbatim}\n\\end{commandbox}")
end

-- A heading that introduces a table starts on a page that has room for both.
function Pandoc(doc)
  local out = {}
  for i, block in ipairs(doc.blocks) do
    local after = doc.blocks[i + 1]
    local introduced = after and (after.t == "Table" or (after.t == "Para" and doc.blocks[i + 2] and doc.blocks[i + 2].t == "Table"))
    local table_block = introduced and (after.t == "Table" and after or doc.blocks[i + 2])
    if block.t == "Header" and block.level == 2 and table_block then
      local rows = 0
      for _, body in ipairs(table_block.bodies) do rows = rows + #body.body end
      table.insert(out, pandoc.RawBlock("latex", "\\Needspace{" .. (math.min(rows, 10) * 5 + 25) .. "mm}"))
    end
    table.insert(out, block)
  end
  for i, block in ipairs(out) do
    if block.t == "Table" then out[i] = tabular(block) end
  end
  -- The tables of a "long" part may break over pages; a heading keeps some rows with it.
  local all = {}
  for _, block in ipairs(out) do
    if block.t == "Div" and block.classes:includes("long") then
      for _, inner in ipairs(block.content) do
        if inner.t == "Header" then table.insert(all, pandoc.RawBlock("latex", "\\Needspace{34mm}")) end
        local rows = 0
        if inner.t == "Table" then
          for _, body in ipairs(inner.bodies) do rows = rows + #body.body end
        end
        -- A short table stays whole, so that no page is left with its head alone.
        if inner.t == "Table" and rows <= 3 then
          table.insert(all, tabular(inner))
        elseif inner.t == "Table" then
          local tex = pandoc.write(pandoc.Pandoc({ pandoc.walk_block(inner, { Code = breakable }) }), "latex")
          -- The closing rule follows the last row, so that no page gets the head and the rule alone.
          tex = tex:gsub("\\bottomrule\\noalign{}\n(\\endlastfoot)", "%1")
          tex = tex:gsub("\\\\\n(\\end{longtable})", "\\\\*\n\\bottomrule\\noalign{}\n%1")
          table.insert(all, pandoc.RawBlock("latex", "{\\footnotesize\\sffamily\n" .. tex .. "\n}"))
        else
          table.insert(all, inner)
        end
      end
    else
      table.insert(all, block)
    end
  end
  doc.blocks = all
  return doc
end

-- A link to another part of the book also names the page.
function Link(el)
  if el.target:sub(1, 1) == "#" then
    return { el, pandoc.RawInline("latex", "~(page~\\pageref{" .. el.target:sub(2) .. "})") }
  end
end
